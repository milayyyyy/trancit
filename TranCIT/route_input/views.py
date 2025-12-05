# --- START OF FILE: route_input/views.py ---

from django.shortcuts import render, redirect, get_object_or_404
from django.core.cache import cache
from django.conf import settings
from django.db import DatabaseError
from django.db.models import Q
from django.views.decorators.http import require_POST, require_GET
from django.contrib.auth.decorators import login_required
from django.contrib.auth import logout
from django.http import JsonResponse, HttpResponseBadRequest, HttpResponseForbidden
from django.utils import timezone
from decimal import Decimal, InvalidOperation
from geopy.geocoders import Nominatim
from geopy.distance import geodesic
from geopy.exc import GeocoderTimedOut, GeocoderServiceError
import openrouteservice
import json
import logging
import folium
from folium.plugins import AntPath, MiniMap, LocateControl
import requests
import urllib.parse

# --- (1/2) MODIFICATION: IMPORT ceil ---
from math import ceil
# --- END MODIFICATION ---

from django.urls import reverse

from .forms import RouteForm, JeepneySuggestionForm
from .models import Route, SavedRoute, Landmark, JeepneyRoute, RouteStop, FareConfig
from .jeepney_data import JEEPNEY_ROUTES, LANDMARKS


# -----------------------------
# Configuration / Constants
# -----------------------------
logger = logging.getLogger(__name__)

# Cities for Cebu-area heuristics
CEBU_CITY_KEYWORDS = ["cebu", "mandaue", "lapu", "liloan", "consolacion", "talisay"]

# Default map center (put in settings if you prefer)
# More precise Cebu City center coordinates
DEFAULT_MAP_CENTER = getattr(settings, 'DEFAULT_MAP_CENTER', (10.3157, 123.8854))
DEFAULT_MAP_ZOOM = getattr(settings, 'DEFAULT_MAP_ZOOM', 15)

# Higher zoom for detailed street view
DETAILED_ZOOM = 17

# Cache timeouts (seconds)
GEOCODE_CACHE_TTL = getattr(settings, 'GEOCODE_CACHE_TTL', 24 * 60 * 60)  # 24 hours
ORS_ROUTE_CACHE_TTL = getattr(settings, 'ORS_ROUTE_CACHE_TTL', 6 * 60 * 60)  # 6 hours
MAP_HTML_CACHE_TTL = getattr(settings, 'MAP_HTML_CACHE_TTL', 5 * 60)  # 5 minutes

# Google Maps API Configuration (DISABLED - using Mapbox instead)
# GOOGLE_MAPS_API_KEY = getattr(settings, 'GOOGLE_MAPS_API_KEY', None)
GOOGLE_MAPS_API_KEY = None  # Disabled - using Mapbox
GOOGLE_MAPS_GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json"
GOOGLE_MAPS_DIRECTIONS_URL = "https://maps.googleapis.com/maps/api/directions/json"

# Mapbox API Configuration
MAPBOX_ACCESS_TOKEN = getattr(settings, 'MAPBOX_ACCESS_TOKEN', None)

# RoutePH API Configuration (fallback)
ROUTEPH_API_BASE = "https://routeph.com/api"
ROUTEPH_API_KEY = getattr(settings, 'ROUTEPH_API_KEY', None)

LANDMARK_TO_ROUTES = {}

# Build a reverse lookup: landmark -> list of jeepney codes that serve it
def _build_landmark_to_routes():
    """Build a lookup table from landmarks to jeepney routes."""
    lookup = {}
    for code, route_data in JEEPNEY_ROUTES.items():
        path = route_data.get('path', [])
        for stop in path:
            if stop not in lookup:
                lookup[stop] = []
            if code not in lookup[stop]:
                lookup[stop].append(code)
    return lookup

LANDMARK_TO_ROUTES_CACHE = _build_landmark_to_routes()

# Init geolocator (fallback)
geolocator = Nominatim(user_agent=getattr(settings, 'GEOCODER_USER_AGENT', 'trancit_app_geocoder'))

# Initialize ORS client (may raise if not configured)
ORS_API_KEY = getattr(settings, 'ORS_API_KEY', None)
if ORS_API_KEY:
    ors_client = openrouteservice.Client(key=ORS_API_KEY)
else:
    ors_client = None


# -----------------------------
# Helper functions
# -----------------------------

def _cache_key_for_geocode(address: str) -> str:
    return f"geo:{address.strip().lower()}"


# -----------------------------
# Google Maps API Functions
# -----------------------------

def google_geocode(query: str):
    """
    Use Google Maps Geocoding API.
    Returns tuple (latitude, longitude, formatted_address) or None.
    """
    if not GOOGLE_MAPS_API_KEY:
        logger.warning("Google Maps API key not configured")
        return None
    
    try:
        params = {
            'address': query,
            'key': GOOGLE_MAPS_API_KEY,
            'region': 'ph',  # Bias to Philippines
            'components': 'country:PH'  # Restrict to Philippines
        }
        
        response = requests.get(GOOGLE_MAPS_GEOCODE_URL, params=params, timeout=10)
        
        if response.status_code == 200:
            data = response.json()
            if data.get('status') == 'OK' and data.get('results'):
                result = data['results'][0]
                location = result['geometry']['location']
                return (
                    float(location['lat']),
                    float(location['lng']),
                    result.get('formatted_address', query)
                )
            elif data.get('status') == 'ZERO_RESULTS':
                logger.info(f"Google geocode: No results for '{query}'")
            else:
                logger.warning(f"Google geocode error: {data.get('status')} - {data.get('error_message', '')}")
    except Exception as e:
        logger.warning(f"Google geocode error for '{query}': {e}")
    
    return None


def google_directions(origin_lat, origin_lon, dest_lat, dest_lon, mode='transit'):
    """
    Use Google Maps Directions API.
    mode: 'transit', 'driving', 'walking', 'bicycling'
    Returns dict with routes info or None.
    
    NOTE: Disabled - using Mapbox for routing instead.
    """
    # Disabled - using Mapbox instead
    return None
    
    if not GOOGLE_MAPS_API_KEY:
        # Silently return None instead of logging warning
        return None
    
    try:
        params = {
            'origin': f"{origin_lat},{origin_lon}",
            'destination': f"{dest_lat},{dest_lon}",
            'mode': mode,
            'key': GOOGLE_MAPS_API_KEY,
            'region': 'ph',
            'alternatives': 'true'  # Get alternative routes
        }
        
        # For transit, add transit preferences
        if mode == 'transit':
            params['transit_mode'] = 'bus'  # Jeepneys are categorized as bus
            params['transit_routing_preference'] = 'fewer_transfers'
        
        response = requests.get(GOOGLE_MAPS_DIRECTIONS_URL, params=params, timeout=15)
        
        if response.status_code == 200:
            data = response.json()
            if data.get('status') == 'OK' and data.get('routes'):
                return data
            else:
                logger.warning(f"Google directions: {data.get('status')} - {data.get('error_message', '')}")
    except Exception as e:
        logger.warning(f"Google directions error: {e}")
    
    return None


def google_transit_routes(origin_lat, origin_lon, dest_lat, dest_lon):
    """
    Get transit routes from Google Maps API and parse them into a friendly format.
    Returns list of route suggestions with jeepney/bus info.
    """
    directions = google_directions(origin_lat, origin_lon, dest_lat, dest_lon, mode='transit')
    
    if not directions or not directions.get('routes'):
        return []
    
    suggestions = []
    
    for route in directions['routes'][:3]:  # Top 3 routes
        legs = route.get('legs', [])
        if not legs:
            continue
        
        leg = legs[0]
        steps = leg.get('steps', [])
        
        transit_steps = []
        for step in steps:
            if step.get('travel_mode') == 'TRANSIT':
                transit_details = step.get('transit_details', {})
                line = transit_details.get('line', {})
                
                transit_steps.append({
                    'type': 'transit',
                    'vehicle_type': line.get('vehicle', {}).get('type', 'BUS'),
                    'line_name': line.get('short_name') or line.get('name', 'Unknown'),
                    'departure_stop': transit_details.get('departure_stop', {}).get('name', ''),
                    'arrival_stop': transit_details.get('arrival_stop', {}).get('name', ''),
                    'num_stops': transit_details.get('num_stops', 0),
                    'duration': step.get('duration', {}).get('text', ''),
                    'instructions': step.get('html_instructions', '')
                })
            elif step.get('travel_mode') == 'WALKING':
                transit_steps.append({
                    'type': 'walking',
                    'distance': step.get('distance', {}).get('text', ''),
                    'duration': step.get('duration', {}).get('text', ''),
                    'instructions': step.get('html_instructions', '')
                })
        
        if transit_steps:
            suggestions.append({
                'total_duration': leg.get('duration', {}).get('text', ''),
                'total_distance': leg.get('distance', {}).get('text', ''),
                'departure_time': leg.get('departure_time', {}).get('text', ''),
                'arrival_time': leg.get('arrival_time', {}).get('text', ''),
                'steps': transit_steps,
                'polyline': route.get('overview_polyline', {}).get('points', '')
            })
    
    return suggestions


def get_google_transit_suggestions(origin_lat, origin_lon, dest_lat, dest_lon):
    """
    Get transit routes from Google Maps and format them for the UI.
    Returns suggestions in the same format as find_best_jeepneys() for compatibility.
    """
    directions = google_directions(origin_lat, origin_lon, dest_lat, dest_lon, mode='transit')
    
    if not directions or not directions.get('routes'):
        return []
    
    suggestions = []
    
    for route_idx, route in enumerate(directions.get('routes', [])[:5]):  # Top 5 routes
        legs = route.get('legs', [])
        if not legs:
            continue
        
        leg = legs[0]
        steps = leg.get('steps', [])
        
        # Count transit segments
        transit_segments = [s for s in steps if s.get('travel_mode') == 'TRANSIT']
        walking_segments = [s for s in steps if s.get('travel_mode') == 'WALKING']
        
        if not transit_segments:
            continue
        
        # Get polyline for this route
        polyline = route.get('overview_polyline', {}).get('points', '')
        path_coords = decode_polyline(polyline) if polyline else []
        
        # Calculate total distance for fare estimation
        total_distance_m = leg.get('distance', {}).get('value', 0)
        total_distance_km = total_distance_m / 1000
        
        # Calculate fare based on distance
        regular_fare = calculate_fare('Jeepney', total_distance_km, None, is_student=False)
        student_fare = calculate_fare('Jeepney', total_distance_km, None, is_student=True)
        
        # Build the suggestion object
        if len(transit_segments) == 1:
            # Direct route (single transit)
            transit = transit_segments[0]
            transit_details = transit.get('transit_details', {})
            line = transit_details.get('line', {})
            
            # Get walking distances
            walk_to_stop = ''
            walk_from_stop = ''
            for i, step in enumerate(steps):
                if step.get('travel_mode') == 'WALKING':
                    if i < steps.index(transit):
                        walk_to_stop = step.get('distance', {}).get('text', '')
                    else:
                        walk_from_stop = step.get('distance', {}).get('text', '')
            
            suggestion = {
                'type': 'direct',
                'source': 'google_maps',
                'code': line.get('short_name') or line.get('name', 'Transit'),
                'description': f"{line.get('vehicle', {}).get('name', 'Bus')} - {line.get('name', '')}",
                'vehicle_type': line.get('vehicle', {}).get('type', 'BUS'),
                'board_at': transit_details.get('departure_stop', {}).get('name', 'Start'),
                'alight_at': transit_details.get('arrival_stop', {}).get('name', 'End'),
                'walk_dist': walk_to_stop or 'Short walk',
                'walk_dist_dest': walk_from_stop or 'Short walk',
                'num_stops': transit_details.get('num_stops', 0),
                'duration': leg.get('duration', {}).get('text', ''),
                'departure_time': leg.get('departure_time', {}).get('text', ''),
                'arrival_time': leg.get('arrival_time', {}).get('text', ''),
                'ride_distance_km': round(total_distance_km, 2),
                'regular_fare': f"₱{regular_fare:.2f}" if regular_fare else "N/A",
                'student_fare': f"₱{student_fare:.2f}" if student_fare else "N/A",
                'path_coords': path_coords,
                'board_coords': (
                    transit_details.get('departure_stop', {}).get('location', {}).get('lat'),
                    transit_details.get('departure_stop', {}).get('location', {}).get('lng')
                ),
                'alight_coords': (
                    transit_details.get('arrival_stop', {}).get('location', {}).get('lat'),
                    transit_details.get('arrival_stop', {}).get('location', {}).get('lng')
                )
            }
            suggestions.append(suggestion)
            
        else:
            # Multi-transit route (with transfers)
            transit_codes = []
            transfer_points = []
            
            for i, transit in enumerate(transit_segments):
                transit_details = transit.get('transit_details', {})
                line = transit_details.get('line', {})
                code = line.get('short_name') or line.get('name', f'Transit {i+1}')
                transit_codes.append(code)
                
                if i > 0:
                    # This is a transfer point
                    transfer_points.append(transit_details.get('departure_stop', {}).get('name', 'Transfer'))
            
            first_transit = transit_segments[0].get('transit_details', {})
            last_transit = transit_segments[-1].get('transit_details', {})
            
            # Get walking distance to first stop
            walk_to_stop = ''
            for step in steps:
                if step.get('travel_mode') == 'WALKING':
                    walk_to_stop = step.get('distance', {}).get('text', '')
                    break
            
            # Get walking distance from last stop
            walk_from_stop = ''
            for step in reversed(steps):
                if step.get('travel_mode') == 'WALKING':
                    walk_from_stop = step.get('distance', {}).get('text', '')
                    break
            
            suggestion = {
                'type': 'transfer',
                'source': 'google_maps',
                'code_1': transit_codes[0] if transit_codes else 'Transit 1',
                'code_2': transit_codes[1] if len(transit_codes) > 1 else 'Transit 2',
                'all_codes': transit_codes,
                'description': f"{len(transit_segments)-1} transfer(s) via {', '.join(transfer_points[:2])}",
                'board_at': first_transit.get('departure_stop', {}).get('name', 'Start'),
                'transfer_at': transfer_points[0] if transfer_points else 'Transfer Point',
                'all_transfers': transfer_points,
                'alight_at': last_transit.get('arrival_stop', {}).get('name', 'End'),
                'walk_dist': walk_to_stop or 'Short walk',
                'walk_dist_dest': walk_from_stop or 'Short walk',
                'duration': leg.get('duration', {}).get('text', ''),
                'departure_time': leg.get('departure_time', {}).get('text', ''),
                'arrival_time': leg.get('arrival_time', {}).get('text', ''),
                'total_distance_km': round(total_distance_km, 2),
                'regular_fare': f"₱{regular_fare:.2f}" if regular_fare else "N/A",
                'student_fare': f"₱{student_fare:.2f}" if student_fare else "N/A",
                'path_coords': path_coords,
                'board_coords': (
                    first_transit.get('departure_stop', {}).get('location', {}).get('lat'),
                    first_transit.get('departure_stop', {}).get('location', {}).get('lng')
                ),
                'alight_coords': (
                    last_transit.get('arrival_stop', {}).get('location', {}).get('lat'),
                    last_transit.get('arrival_stop', {}).get('location', {}).get('lng')
                )
            }
            suggestions.append(suggestion)
    
    return suggestions


def decode_polyline(polyline_str):
    """
    Decodes a Google Maps encoded polyline string into a list of lat/lng tuples.
    """
    index, lat, lng = 0, 0, 0
    coordinates = []
    
    while index < len(polyline_str):
        # Latitude
        shift, result = 0, 0
        while True:
            b = ord(polyline_str[index]) - 63
            index += 1
            result |= (b & 0x1f) << shift
            shift += 5
            if b < 0x20:
                break
        lat += (~(result >> 1) if (result & 1) else (result >> 1))
        
        # Longitude
        shift, result = 0, 0
        while True:
            b = ord(polyline_str[index]) - 63
            index += 1
            result |= (b & 0x1f) << shift
            shift += 5
            if b < 0x20:
                break
        lng += (~(result >> 1) if (result & 1) else (result >> 1))
        
        coordinates.append([lat / 1e5, lng / 1e5])
    
    return coordinates


def find_nearby_landmarks(lat, lon, threshold_km=1.5):
    """
    Find landmarks within threshold_km of a given point.
    Returns list of (landmark_name, distance_km, coords).
    Increased threshold to 1.5km for better coverage in Cebu.
    """
    results = []
    point = (lat, lon)
    
    for name, coords in LANDMARKS.items():
        dist = geodesic(point, coords).km
        if dist <= threshold_km:
            results.append({
                'name': name,
                'distance_km': dist,
                'coords': coords
            })
    
    # Sort by distance
    results.sort(key=lambda x: x['distance_km'])
    return results


def find_matching_jeepney_codes(origin_lat, origin_lon, dest_lat, dest_lon, threshold_km=1.5):
    """
    Find jeepney codes that can serve a route from origin to destination.
    Uses the local JEEPNEY_ROUTES and LANDMARKS data.
    
    Returns list of suggestions with:
    - code: Jeepney code (e.g., "12L", "04H")
    - type: 'direct' or 'transfer'
    - board_at, alight_at, transfer_at
    - walk distances
    - fare info
    - detailed walking instructions
    """
    suggestions = []
    
    # Find landmarks near origin and destination with larger radius
    origin_landmarks = find_nearby_landmarks(origin_lat, origin_lon, threshold_km)
    dest_landmarks = find_nearby_landmarks(dest_lat, dest_lon, threshold_km)
    
    logger.info(f"Found {len(origin_landmarks)} landmarks near origin, {len(dest_landmarks)} near destination")
    
    if not origin_landmarks or not dest_landmarks:
        logger.info(f"No nearby landmarks found. Origin: {len(origin_landmarks)}, Dest: {len(dest_landmarks)}")
        return suggestions
    
    # Build lookup: landmark -> routes serving it
    origin_routes = {}  # route_code -> {stop, distance}
    dest_routes = {}
    
    for landmark in origin_landmarks:
        name = landmark['name']
        routes = LANDMARK_TO_ROUTES_CACHE.get(name, [])
        for route_code in routes:
            if route_code not in origin_routes or landmark['distance_km'] < origin_routes[route_code]['distance_km']:
                origin_routes[route_code] = {
                    'stop': name,
                    'distance_km': landmark['distance_km'],
                    'coords': landmark['coords']
                }
    
    for landmark in dest_landmarks:
        name = landmark['name']
        routes = LANDMARK_TO_ROUTES_CACHE.get(name, [])
        for route_code in routes:
            if route_code not in dest_routes or landmark['distance_km'] < dest_routes[route_code]['distance_km']:
                dest_routes[route_code] = {
                    'stop': name,
                    'distance_km': landmark['distance_km'],
                    'coords': landmark['coords']
                }
    
    logger.info(f"Routes serving origin: {list(origin_routes.keys())}")
    logger.info(f"Routes serving destination: {list(dest_routes.keys())}")
    
    # STRATEGY A: Direct Routes (same jeepney code serves both origin and destination)
    common_routes = set(origin_routes.keys()) & set(dest_routes.keys())
    
    for code in common_routes:
        origin_info = origin_routes[code]
        dest_info = dest_routes[code]
        route_data = JEEPNEY_ROUTES.get(code, {})
        path = route_data.get('path', [])
        
        try:
            # Check if origin comes before destination in the path
            origin_idx = path.index(origin_info['stop'])
            dest_idx = path.index(dest_info['stop'])
            
            if origin_idx < dest_idx:
                # Valid direction - calculate ride distance
                ride_dist = geodesic(origin_info['coords'], dest_info['coords']).km
                regular_fare = calculate_fare('Jeepney', ride_dist, None, is_student=False)
                student_fare = calculate_fare('Jeepney', ride_dist, None, is_student=True)
                
                # Get stops between
                stops_between = path[origin_idx:dest_idx+1]
                
                # Estimate travel time (avg 15 km/h in Cebu traffic)
                est_time_min = int((ride_dist / 15) * 60 + 2)  # Add 2 min for stops
                
                suggestions.append({
                    'type': 'direct',
                    'source': 'local_data',
                    'code': code,
                    'description': route_data.get('description', ''),
                    'board_at': origin_info['stop'],
                    'alight_at': dest_info['stop'],
                    'walk_to_stop': f"Walk {origin_info['distance_km']*1000:.0f}m to {origin_info['stop']}",
                    'walk_from_stop': f"Walk {dest_info['distance_km']*1000:.0f}m from {dest_info['stop']} to destination",
                    'walk_dist': f"{origin_info['distance_km']*1000:.0f}m",
                    'walk_dist_dest': f"{dest_info['distance_km']*1000:.0f}m",
                    'board_coords': origin_info['coords'],
                    'alight_coords': dest_info['coords'],
                    'ride_distance_km': round(ride_dist, 2),
                    'regular_fare': f"₱{regular_fare:.2f}" if regular_fare else "₱13.00",
                    'student_fare': f"₱{student_fare:.2f}" if student_fare else "₱10.40",
                    'num_stops': dest_idx - origin_idx,
                    'stops_list': stops_between,
                    'duration': f"{est_time_min} min",
                    'instructions': [
                        f"🚶 Walk {origin_info['distance_km']*1000:.0f}m to {origin_info['stop']}",
                        f"🚌 Board {code} jeepney ({route_data.get('description', '')})",
                        f"📍 Pass through {dest_idx - origin_idx} stops",
                        f"🛑 Alight at {dest_info['stop']}",
                        f"🚶 Walk {dest_info['distance_km']*1000:.0f}m to your destination"
                    ]
                })
        except ValueError:
            continue
    
    # Sort direct routes by walking distance
    direct_suggestions = [s for s in suggestions if s['type'] == 'direct']
    direct_suggestions.sort(key=lambda x: float(x['walk_dist'].replace('m', '')))
    
    # STRATEGY B: Transfer Routes (if no or few direct routes found)
    transfer_suggestions = []
    
    for origin_code, origin_info in origin_routes.items():
        origin_path = JEEPNEY_ROUTES.get(origin_code, {}).get('path', [])
        origin_path_set = set(origin_path)
        origin_desc = JEEPNEY_ROUTES.get(origin_code, {}).get('description', '')
        
        for dest_code, dest_info in dest_routes.items():
            if origin_code == dest_code:
                continue
                
            dest_path = JEEPNEY_ROUTES.get(dest_code, {}).get('path', [])
            dest_desc = JEEPNEY_ROUTES.get(dest_code, {}).get('description', '')
            common_stops = origin_path_set & set(dest_path)
            
            if common_stops:
                # Find a valid transfer point
                try:
                    origin_board_idx = origin_path.index(origin_info['stop'])
                    
                    for stop in origin_path[origin_board_idx + 1:]:
                        if stop in common_stops:
                            dest_path_idx = dest_path.index(stop)
                            dest_alight_idx = dest_path.index(dest_info['stop'])
                            
                            if dest_path_idx < dest_alight_idx:
                                # Valid transfer
                                transfer_coords = LANDMARKS.get(stop)
                                if not transfer_coords:
                                    continue
                                
                                # Calculate distances
                                leg1_dist = geodesic(origin_info['coords'], transfer_coords).km
                                leg2_dist = geodesic(transfer_coords, dest_info['coords']).km
                                
                                # Calculate fares
                                leg1_regular = calculate_fare('Jeepney', leg1_dist, None, is_student=False)
                                leg1_student = calculate_fare('Jeepney', leg1_dist, None, is_student=True)
                                leg2_regular = calculate_fare('Jeepney', leg2_dist, None, is_student=False)
                                leg2_student = calculate_fare('Jeepney', leg2_dist, None, is_student=True)
                                
                                total_regular = (leg1_regular or Decimal('13')) + (leg2_regular or Decimal('13'))
                                total_student = (leg1_student or Decimal('10.40')) + (leg2_student or Decimal('10.40'))
                                
                                # Estimate time
                                est_time_min = int(((leg1_dist + leg2_dist) / 15) * 60 + 5)  # Add 5 min for transfer
                                
                                transfer_suggestions.append({
                                    'type': 'transfer',
                                    'source': 'local_data',
                                    'code_1': origin_code,
                                    'code_2': dest_code,
                                    'all_codes': [origin_code, dest_code],
                                    'description': f"Take {origin_code} then transfer to {dest_code} at {stop}",
                                    'board_at': origin_info['stop'],
                                    'transfer_at': stop,
                                    'alight_at': dest_info['stop'],
                                    'walk_to_stop': f"Walk {origin_info['distance_km']*1000:.0f}m to {origin_info['stop']}",
                                    'walk_from_stop': f"Walk {dest_info['distance_km']*1000:.0f}m from {dest_info['stop']}",
                                    'walk_dist': f"{origin_info['distance_km']*1000:.0f}m",
                                    'walk_dist_dest': f"{dest_info['distance_km']*1000:.0f}m",
                                    'board_coords': origin_info['coords'],
                                    'transfer_coords': transfer_coords,
                                    'alight_coords': dest_info['coords'],
                                    'total_distance_km': round(leg1_dist + leg2_dist, 2),
                                    'regular_fare': f"₱{total_regular:.2f}",
                                    'student_fare': f"₱{total_student:.2f}",
                                    'duration': f"{est_time_min} min",
                                    'instructions': [
                                        f"🚶 Walk {origin_info['distance_km']*1000:.0f}m to {origin_info['stop']}",
                                        f"🚌 Board {origin_code} jeepney ({origin_desc})",
                                        f"🔄 Alight and transfer at {stop}",
                                        f"🚌 Board {dest_code} jeepney ({dest_desc})",
                                        f"🛑 Alight at {dest_info['stop']}",
                                        f"🚶 Walk {dest_info['distance_km']*1000:.0f}m to your destination"
                                    ]
                                })
                                break
                except ValueError:
                    continue
        
        if len(transfer_suggestions) >= 10:
            break
    
    # Sort transfer routes by total walk distance
    transfer_suggestions.sort(key=lambda x: float(x['walk_dist'].replace('m', '')) + float(x['walk_dist_dest'].replace('m', '')))
    
    # Combine: prioritize direct routes, then transfers
    all_suggestions = direct_suggestions[:5] + transfer_suggestions[:5]
    
    return all_suggestions[:8]


def get_google_route(origin_lat, origin_lon, dest_lat, dest_lon, mode='driving'):
    """
    Get route from Google Maps Directions API for a specific mode.
    Returns dict with path_coords, distance, duration, steps or None.
    """
    directions = google_directions(origin_lat, origin_lon, dest_lat, dest_lon, mode=mode)
    
    if not directions or not directions.get('routes'):
        return None
    
    route = directions['routes'][0]
    legs = route.get('legs', [])
    
    if not legs:
        return None
    
    leg = legs[0]
    
    # Decode polyline to get path coordinates
    polyline = route.get('overview_polyline', {}).get('points', '')
    path_coords = decode_polyline(polyline) if polyline else []
    
    # Get distance and duration
    distance_m = leg.get('distance', {}).get('value', 0)
    duration_s = leg.get('duration', {}).get('value', 0)
    
    # Parse steps for detailed instructions
    steps = []
    for step in leg.get('steps', []):
        step_info = {
            'instruction': step.get('html_instructions', ''),
            'distance': step.get('distance', {}).get('text', ''),
            'duration': step.get('duration', {}).get('text', ''),
            'travel_mode': step.get('travel_mode', mode.upper())
        }
        
        # For transit, add transit details
        if step.get('travel_mode') == 'TRANSIT':
            transit = step.get('transit_details', {})
            line = transit.get('line', {})
            step_info['transit'] = {
                'line_name': line.get('short_name') or line.get('name', ''),
                'vehicle_type': line.get('vehicle', {}).get('type', 'BUS'),
                'departure_stop': transit.get('departure_stop', {}).get('name', ''),
                'arrival_stop': transit.get('arrival_stop', {}).get('name', ''),
                'num_stops': transit.get('num_stops', 0)
            }
        
        steps.append(step_info)
    
    return {
        'path_coords': path_coords,
        'distance_km': distance_m / 1000,
        'distance_text': leg.get('distance', {}).get('text', ''),
        'duration_minutes': duration_s / 60,
        'duration_text': leg.get('duration', {}).get('text', ''),
        'steps': steps,
        'start_address': leg.get('start_address', ''),
        'end_address': leg.get('end_address', '')
    }


# -----------------------------
# RoutePH API Functions (Fallback)
# -----------------------------

def routeph_geocode(query: str):
    """
    Use RoutePH Nominatim API for geocoding (optimized for Philippines).
    Returns tuple (latitude, longitude, display_name) or None.
    """
    try:
        url = f"{ROUTEPH_API_BASE}/nominatim/search"
        params = {
            'q': query,
            'format': 'json',
            'countrycodes': 'ph',  # Bias to Philippines
            'limit': 1
        }
        headers = {}
        if ROUTEPH_API_KEY:
            headers['Authorization'] = f'Bearer {ROUTEPH_API_KEY}'
        
        response = requests.get(url, params=params, headers=headers, timeout=10)
        
        if response.status_code == 200:
            data = response.json()
            if data and len(data) > 0:
                result = data[0]
                return (
                    float(result['lat']),
                    float(result['lon']),
                    result.get('display_name', query)
                )
    except Exception as e:
        logger.warning(f"RoutePH geocode error for '{query}': {e}")
    
    return None


def routeph_route(start_lon, start_lat, end_lon, end_lat, profile='driving'):
    """
    Use RoutePH OSRM API for routing.
    Returns dict with distance, duration, geometry or None.
    """
    try:
        url = f"{ROUTEPH_API_BASE}/osrm/v1/{profile}/{start_lon},{start_lat};{end_lon},{end_lat}"
        params = {
            'overview': 'full',
            'geometries': 'geojson'
        }
        headers = {}
        if ROUTEPH_API_KEY:
            headers['Authorization'] = f'Bearer {ROUTEPH_API_KEY}'
        
        response = requests.get(url, params=params, headers=headers, timeout=10)
        
        if response.status_code == 200:
            data = response.json()
            if data.get('routes') and len(data['routes']) > 0:
                route = data['routes'][0]
                return {
                    'distance': route.get('distance', 0),  # meters
                    'duration': route.get('duration', 0),  # seconds
                    'geometry': route.get('geometry', {})  # GeoJSON
                }
    except Exception as e:
        logger.warning(f"RoutePH routing error: {e}")
    
    return None


def cached_geocode(address: str):
    """
    Enhanced geocoding with caching and multiple fallback strategies.
    Priority: Local DB → LANDMARKS dict → Google Maps → RoutePH → Nominatim
    Returns tuple (latitude, longitude, address) or None.
    """
    if not address:
        return None

    key = _cache_key_for_geocode(address)
    cached = cache.get(key)
    if cached:
        return cached

    query = address.strip()
    lower = query.lower()
    
    # STEP 1: Check if this is a known landmark in our database
    landmark = Landmark.objects.filter(name__iexact=query).first()
    if not landmark:
        landmark = Landmark.objects.filter(name__icontains=query).first()
    
    if landmark:
        cached_val = (float(landmark.latitude), float(landmark.longitude), landmark.name)
        cache.set(key, cached_val, GEOCODE_CACHE_TTL)
        logger.info(f"Geocoded '{query}' from local landmark database")
        return cached_val
    
    # STEP 2: Check LANDMARKS dict (hardcoded high-accuracy coordinates)
    for landmark_name, coords in LANDMARKS.items():
        if landmark_name.lower() == lower or lower in landmark_name.lower():
            cached_val = (coords[0], coords[1], landmark_name)
            cache.set(key, cached_val, GEOCODE_CACHE_TTL)
            logger.info(f"Geocoded '{query}' from LANDMARKS dict")
            return cached_val
    
    # Add Cebu context if not present
    if not any(city in lower for city in CEBU_CITY_KEYWORDS):
        query_with_context = f"{query}, Cebu City, Philippines"
    else:
        query_with_context = f"{query}, Philippines"
    
    # STEP 3: Try Google Maps API (most accurate)
    if GOOGLE_MAPS_API_KEY:
        result = google_geocode(query_with_context)
        if result:
            cached_val = (round(result[0], 6), round(result[1], 6), result[2])
            cache.set(key, cached_val, GEOCODE_CACHE_TTL)
            logger.info(f"Geocoded '{query}' from Google Maps API")
            return cached_val
    
    # STEP 4: Try RoutePH API (fallback, optimized for Philippines)
    result = routeph_geocode(query_with_context)
    if result:
        cached_val = (round(result[0], 6), round(result[1], 6), result[2])
        cache.set(key, cached_val, GEOCODE_CACHE_TTL)
        logger.info(f"Geocoded '{query}' from RoutePH API")
        return cached_val
    
    # STEP 5: Fallback to Nominatim (geopy)
    try:
        location = geolocator.geocode(
            query_with_context, 
            timeout=10,
            viewbox=[(10.45, 123.80), (10.25, 124.00)],
            bounded=False
        )

        if location:
            cached_val = (
                round(location.latitude, 6), 
                round(location.longitude, 6), 
                getattr(location, 'address', None)
            )
            cache.set(key, cached_val, GEOCODE_CACHE_TTL)
            logger.info(f"Geocoded '{query}' from Nominatim fallback")
            return cached_val

    except (GeocoderTimedOut, GeocoderServiceError) as e:
        logger.warning("Geocoder error for %s: %s", address, e, exc_info=True)

    return None


def _parse_decimal(value):
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return None


def calculate_distance_and_time(start_lat, start_lon, end_lat, end_lon):
    """Approximate (geodesic) distance and a naive travel time estimate."""
    if not all([start_lat, start_lon, end_lat, end_lon]):
        return None, None

    try:
        coords_1 = (float(start_lat), float(start_lon))
        coords_2 = (float(end_lat), float(end_lon))
        distance_km = geodesic(coords_1, coords_2).km
        # conservative average speed assumption (kph)
        average_speed_kph = 20
        travel_time_minutes = (distance_km / average_speed_kph) * 60
        return Decimal(f"{distance_km:.2f}"), Decimal(f"{travel_time_minutes:.2f}")
    except Exception:
        logger.exception("Failed to calculate geodesic distance")
        return None, None


def calculate_fare(transport_type, distance_km, travel_time_minutes, is_student=False):
    """
    Calculates fare using official Cebu Jeepney Fare Matrix (October 8, 2023).
    
    Regular Fare:
    - First 4km: ₱13.00
    - 5km: ₱14.75, 6km: ₱16.50, etc. (+₱1.75 per km after 4km)
    
    Student/Elderly/Disabled (20% discount):
    - First 4km: ₱10.50
    - 5km: ₱11.75, 6km: ₱13.25, etc.
    """
    if distance_km is None:
        return None
    
    try:
        dist = float(distance_km)
        
        if transport_type == 'Jeepney':
            # Official Cebu Jeepney Fare Matrix (Effective October 8, 2023)
            # Base fare: ₱13.00 for first 4km
            # Additional: ₱1.75 per km after 4km
            
            if dist <= 4:
                regular_fare = 13.00
            else:
                extra_km = dist - 4
                regular_fare = 13.00 + (extra_km * 1.75)
            
            # Student/Elderly/Disabled get 20% discount
            if is_student:
                fare = regular_fare * 0.80
            else:
                fare = regular_fare
            
            # Round to nearest 0.25 (as per official matrix)
            fare = round(fare * 4) / 4
            return Decimal(f"{fare:.2f}")
        
        elif transport_type == 'Bus':
            # Similar structure but different base
            if dist <= 4:
                fare = 15.00
            else:
                fare = 15.00 + ((dist - 4) * 2.00)
            return Decimal(f"{ceil(fare):.2f}")
        
        elif transport_type in ['driving', 'walking', 'cycling', 'driving-traffic']:
            # These are Mapbox routing modes, not transit types - no fare applies
            return None
        
        else:
            # Fallback to database config for other transport types
            config = FareConfig.objects.filter(transport_type=transport_type).first()
            if not config:
                # Silently return None for unknown types
                return None
            
            time = Decimal(travel_time_minutes or 0)
            fare = config.base_fare
            
            if transport_type == 'Taxi':
                fare += (Decimal(dist) * config.extra_km_rate)
                if config.waiting_time_rate_per_min:
                    fare += (time * config.waiting_time_rate_per_min)
            
            elif transport_type == 'Motorcycle':
                if dist <= float(config.initial_distance_km):
                    fare = config.base_fare
                elif dist <= float(config.long_distance_threshold_km or 9999):
                    fare += (Decimal(dist) - config.initial_distance_km) * config.extra_km_rate
                else:
                    middle_distance = config.long_distance_threshold_km - config.initial_distance_km
                    fare += middle_distance * config.extra_km_rate
                    fare += (Decimal(dist) - config.long_distance_threshold_km) * config.long_distance_rate
            
            return Decimal(f"{ceil(float(fare)):.2f}")

    except Exception as e:
        logger.exception(f"Fare calculation failed for {transport_type}: {e}")
        return None


def get_fare_breakdown(distance_km, is_student=False):
    """
    Returns detailed fare breakdown for display to user.
    Based on official Cebu Jeepney Fare Matrix (October 8, 2023).
    """
    dist = float(distance_km)
    dist_rounded = ceil(dist)  # Round up to nearest km
    
    if dist_rounded <= 4:
        regular = 13.00
    else:
        regular = 13.00 + ((dist_rounded - 4) * 1.75)
    
    student = regular * 0.80
    
    # Round to nearest 0.25
    regular = round(regular * 4) / 4
    student = round(student * 4) / 4
    
    return {
        'distance_km': dist_rounded,
        'regular_fare': f"₱{regular:.2f}",
        'student_fare': f"₱{student:.2f}",
        'discount_note': '20% discount for Students/Elderly/PWD'
    }


def _ors_cache_key(a_lat, a_lon, b_lat, b_lon, profile):
    return f"ors:{float(a_lat):.6f},{float(a_lon):.6f}:{float(b_lat):.6f},{float(b_lon):.6f}:{profile}"


def get_route_geojson_cached(start_lat, start_lon, end_lat, end_lon, profile='driving-car'):
    """Fetch a geojson route from ORS with caching. Returns the geojson (dict) or None."""
    if ors_client is None:
        logger.warning("ORS client not configured (no API key)")
        return None

    key = _ors_cache_key(start_lat, start_lon, end_lat, end_lon, profile)
    cached = cache.get(key)
    if cached:
        return cached

    try:
        coords = [(float(start_lon), float(start_lat)), (float(end_lon), float(end_lat))]
        route = ors_client.directions(coordinates=coords, profile=profile, format='geojson')
        cache.set(key, route, ORS_ROUTE_CACHE_TTL)
        return route
    except Exception as e:
        logger.exception("ORS route request failed: %s", e)
        return None


def get_route_and_calculate(start_lat, start_lon, end_lat, end_lon, transport_type='driving-car'):
    profile_map = {
        'Taxi': 'driving-car',
        'Motorcycle': 'driving-car',
        'Jeepney': 'driving-car',
    }
    profile = profile_map.get(transport_type, 'driving-car')
    route_data = get_route_geojson_cached(start_lat, start_lon, end_lat, end_lon, profile=profile)
    if not route_data or 'features' not in route_data or not route_data['features']:
        logger.warning("ORS returned no features for route %s -> %s", (start_lat, start_lon), (end_lat, end_lon))
        return None, None, None

    try:
        feature = route_data['features'][0]
        props = feature.get('properties', {})
        summary = props.get('summary', {})
        distance_m = summary.get('distance', 0)
        duration_s = summary.get('duration', 0)
        distance_km = Decimal(str(distance_m / 1000))
        travel_time_minutes = Decimal(str(duration_s / 60))
        return distance_km, travel_time_minutes, route_data
    except Exception:
        logger.exception("Failed to extract ORS summary")
        return None, None, None


def store_route_path(route_instance, route_geojson):
    """Store route path coordinates on the model instance (as JSON lat/lon list)."""
    if not route_geojson or 'features' not in route_geojson:
        return
    try:
        feature = route_geojson['features'][0]
        coords = feature.get('geometry', {}).get('coordinates', [])
        path_coords = [[float(lat), float(lon)] for lon, lat in coords]
        route_instance.route_path_coords = json.dumps(path_coords)
    except Exception:
        logger.exception("Failed storing route path")


# The @login_required decorator has been removed from this function
def index(request):
    """Main dashboard view. Builds the folium map and handles route calculation for display."""
    error_message = None
    success_message = None

    # Get search/filter parameters from GET request
    origin_q = request.GET.get('origin_search', '')
    dest_q = request.GET.get('destination_search', '')
    transport_q = request.GET.get('transport_type_search', '')
    code_q = request.GET.get('jeepney_code_search', '')

    # Filter suggested routes based on search parameters
    suggested_qs = Route.objects.all().order_by('transport_type', 'code', 'origin')
    filters = Q()
    if origin_q: filters &= Q(origin__icontains=origin_q)
    if dest_q: filters &= Q(destination__icontains=dest_q)
    if transport_q: filters &= Q(transport_type=transport_q)
    if code_q: filters &= Q(code=code_q)
    if filters: suggested_qs = suggested_qs.filter(filters)

    # Initialize forms
    form = RouteForm()
    suggestion_form = JeepneySuggestionForm()

    # Get current origin/destination data from GET request (from Navigate button or pins)
    get_origin_lat = request.GET.get('origin_latitude')
    get_origin_lon = request.GET.get('origin_longitude')
    get_origin_text = request.GET.get('origin_text')
    get_dest_lat = request.GET.get('destination_latitude')
    get_dest_lon = request.GET.get('destination_longitude')
    get_dest_text = request.GET.get('destination_text')

    current_origin_lat = _parse_decimal(get_origin_lat)
    current_origin_lon = _parse_decimal(get_origin_lon)
    current_dest_lat = _parse_decimal(get_dest_lat)
    current_dest_lon = _parse_decimal(get_dest_lon)
    
    # Determine map center
    if current_origin_lat and current_dest_lat:
        center_lat = (float(current_origin_lat) + float(current_dest_lat)) / 2
        center_lon = (float(current_origin_lon) + float(current_dest_lon)) / 2
    elif current_origin_lat:
        center_lat, center_lon = float(current_origin_lat), float(current_origin_lon)
    elif current_dest_lat:
        center_lat, center_lon = float(current_dest_lat), float(current_dest_lon)
    else:
        center_lat, center_lon = DEFAULT_MAP_CENTER

    # Initialize calculated values for context
    calculated_fare = None
    calculated_regular_fare = None
    calculated_student_fare = None
    calculated_distance = None
    calculated_time = None
    
    # --- MODIFIED: Enhanced map with better tiles and controls ---
    m = folium.Map(
        location=[center_lat, center_lon], 
        zoom_start=DEFAULT_MAP_ZOOM, 
        zoom_control=False,
        tiles=None  # We'll add custom tiles
    )
    
    # Add OpenStreetMap as base layer (more accurate for Cebu streets)
    folium.TileLayer(
        tiles='https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        attr='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        name='Street Map',
        max_zoom=19,
        control=True
    ).add_to(m)
    
    # Add satellite view option for landmark verification
    folium.TileLayer(
        tiles='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        attr='Esri',
        name='Satellite',
        max_zoom=19,
        control=True
    ).add_to(m)
    
    # Add layer control to switch between views
    folium.LayerControl(position='topright').add_to(m)
    
    # Add minimap for better navigation context
    MiniMap(
        tile_layer=folium.TileLayer(
            tiles='https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
            attr='OSM'
        ),
        position='bottomleft',
        width=120,
        height=120,
        zoom_level_offset=-5
    ).add_to(m)
    
    # Add locate control to find user's current location
    LocateControl(
        auto_start=False,
        strings={'title': 'Find my location'}
    ).add_to(m)

    if current_origin_lat and current_origin_lon:
        # Enhanced origin marker with precise coordinates in popup
        origin_popup = f"""<div style='min-width:150px'>
            <b>📍 Origin</b><br>
            {get_origin_text or 'Start Point'}<br>
            <small style='color:#666'>({float(current_origin_lat):.6f}, {float(current_origin_lon):.6f})</small>
        </div>"""
        folium.Marker(
            [float(current_origin_lat), float(current_origin_lon)], 
            popup=folium.Popup(origin_popup, max_width=300),
            tooltip="Origin",
            icon=folium.Icon(color='blue', icon='play', prefix='fa')
        ).add_to(m)

    if current_dest_lat and current_dest_lon:
        # Enhanced destination marker with precise coordinates in popup
        dest_popup = f"""<div style='min-width:150px'>
            <b>🏁 Destination</b><br>
            {get_dest_text or 'End Point'}<br>
            <small style='color:#666'>({float(current_dest_lat):.6f}, {float(current_dest_lon):.6f})</small>
        </div>"""
        folium.Marker(
            [float(current_dest_lat), float(current_dest_lon)], 
            popup=folium.Popup(dest_popup, max_width=300),
            tooltip="Destination",
            icon=folium.Icon(color='red', icon='flag-checkered', prefix='fa')
        ).add_to(m)

    # If both origin and destination are set, calculate route and fare
    if current_origin_lat and current_origin_lon and current_dest_lat and current_dest_lon:
        try:
            transport_type_for_route = request.GET.get('transport_type', 'Jeepney')
            
            # Try Google Maps first for route calculation
            distance_km = None
            travel_minutes = None
            path_coords = None
            
            if GOOGLE_MAPS_API_KEY:
                driving_route = get_google_route(
                    current_origin_lat, current_origin_lon,
                    current_dest_lat, current_dest_lon,
                    mode='driving'
                )
                if driving_route:
                    distance_km = Decimal(str(driving_route['distance_km']))
                    travel_minutes = Decimal(str(driving_route['duration_minutes']))
                    path_coords = driving_route['path_coords']
            
            # Fallback to ORS
            route_geojson = None
            if distance_km is None:
                distance_km, travel_minutes, route_geojson = get_route_and_calculate(
                    current_origin_lat, current_origin_lon,
                    current_dest_lat, current_dest_lon,
                    transport_type_for_route
                )
                if route_geojson and 'features' in route_geojson and route_geojson['features']:
                    coords = route_geojson['features'][0]['geometry']['coordinates']
                    path_coords = [[coord[1], coord[0]] for coord in coords]
            
            if distance_km is not None:
                calculated_distance = distance_km
                calculated_time = travel_minutes
                # Calculate both regular and student fares
                calculated_regular_fare = calculate_fare(transport_type_for_route, distance_km, travel_minutes, is_student=False)
                calculated_student_fare = calculate_fare(transport_type_for_route, distance_km, travel_minutes, is_student=True)
                calculated_fare = calculated_regular_fare  # Default to regular

            if path_coords:
                
                # Calculate route info for popup with both fare types
                route_info = f"""<div style='min-width:200px'>
                    <b>🛣️ Route Details</b><br>
                    Distance: {calculated_distance:.2f} km<br>
                    Est. Time: {calculated_time:.0f} min<br>
                    <b>💵 Fare (Regular):</b> ₱{calculated_regular_fare:.2f}<br>
                    <b>🎓 Fare (Student):</b> ₱{calculated_student_fare:.2f}
                </div>""" if calculated_distance else "Calculated Route"
                
                # Draw route outline (for better visibility)
                folium.PolyLine(
                    path_coords, 
                    color="#1a5276", 
                    weight=10, 
                    opacity=0.4
                ).add_to(m)
                
                # Draw main route line
                folium.PolyLine(
                    path_coords, 
                    color="#3498db", 
                    weight=5, 
                    opacity=0.9,
                    popup=folium.Popup(route_info, max_width=250),
                    tooltip="Click for route details"
                ).add_to(m)
                
                # Add direction arrows along the route
                if len(path_coords) > 10:
                    # Add arrows at intervals to show direction
                    from folium.plugins import AntPath
                    AntPath(
                        path_coords,
                        delay=1000,
                        dash_array=[10, 20],
                        color='#2980b9',
                        weight=3,
                        opacity=0.6,
                        pulse_color='#3498db'
                    ).add_to(m)
            else:
                # Fallback: straight line with warning
                folium.PolyLine(
                    [[float(current_origin_lat), float(current_origin_lon)], 
                     [float(current_dest_lat), float(current_dest_lon)]], 
                    color="#e74c3c", 
                    weight=3, 
                    opacity=0.7, 
                    dash_array='10',
                    popup="⚠️ Approximate route (detailed routing unavailable)"
                ).add_to(m)
        except Exception as e:
            logger.error(f"Error drawing route on map: {e}")

    # # Draw suggested routes on the map
    # for route in suggested_qs[:100]:
    #     path_coords = route.get_path_coords()
    #     if path_coords:
    #         folium.PolyLine(path_coords, color='purple', weight=3, opacity=0.7, popup=f"{route.transport_type} {route.code or ''}").add_to(m)
    
    click_js = """
function initFoliumMap() {
  for (const key in window) {
    if (key.startsWith("map_") && window[key] instanceof L.Map) {
      window.map = window[key];
      console.log("✅ Folium map found inside iframe:", key);
      attachHandlers();
      return;
    }
  }
  setTimeout(initFoliumMap, 500);
}

function attachHandlers() {
  if (!window.map) return;
  window.mapClickMode = null;

  var originIcon = L.AwesomeMarkers.icon({ icon: 'circle', prefix: 'fa', markerColor: 'blue' });
  var destIcon = L.AwesomeMarkers.icon({ icon: 'circle', prefix: 'fa', markerColor: 'red' });
  var searchIcon = L.AwesomeMarkers.icon({ icon: 'map-pin', prefix: 'fa', markerColor: 'green' });

  // 1. Handle Messages from Parent (Detect Location / Search)
  window.addEventListener("message", function(event) {
    const data = event.data;
    
    if (data?.type === "SET_PIN_MODE") {
      window.mapClickMode = data.mode;
    }

    if (data?.type === "DRAW_PIN") {
        const { lat, lng, mode, label } = data;
        if (!lat || !lng || !mode) return;

        let markerKey, iconToUse;

        // --- UPDATED LOGIC HERE ---
        if (mode === "origin" || mode === "suggest_origin") {
            markerKey = "originMarker";
            iconToUse = originIcon;
        } else if (mode === "destination" || mode === "suggest_destination") {
            markerKey = "destinationMarker";
            iconToUse = destIcon;
        } else if (mode === "search") {
            markerKey = "searchMarker";
            iconToUse = searchIcon;
        }

        if (window[markerKey]) {
            try { window.map.removeLayer(window[markerKey]); } catch {}
        }
        
        window[markerKey] = L.marker([lat, lng], {icon: iconToUse}).addTo(window.map)
            .bindPopup(label || (mode + ": " + lat.toFixed(5) + ", " + lng.toFixed(5)))
            .openPopup();
        
        window.map.setView([lat, lng], 16);
        window.mapClickMode = null; 
    }

    if (data?.type === "CLEAR_PINS") {
        const mode = data.mode; 
        if (!mode || mode.includes("origin")) {
            if (window["originMarker"]) try { window.map.removeLayer(window["originMarker"]); } catch {}
        }
        if (!mode || mode.includes("destination")) {
            if (window["destinationMarker"]) try { window.map.removeLayer(window["destinationMarker"]); } catch {}
        }
        if (!mode || mode === "search") {
            if (window["searchMarker"]) try { window.map.removeLayer(window["searchMarker"]); } catch {}
        }
    }
  });

  // 2. Handle Clicks on Map (Pinning)
  window.map.on("click", function(e) {
    if (!window.mapClickMode) return;
    const { lat, lng } = e.latlng;

    let markerKey, iconToUse, latInputId, lonInputId, textInputSelector;

    // --- UPDATED LOGIC HERE ---
    if (window.mapClickMode === "origin") {
        markerKey = "originMarker";
        iconToUse = originIcon;
        latInputId = "id_origin_latitude";
        lonInputId = "id_origin_longitude";
        textInputSelector = "input[name='origin']"; 
    } 
    else if (window.mapClickMode === "destination") {
        markerKey = "destinationMarker";
        iconToUse = destIcon;
        latInputId = "id_destination_latitude";
        lonInputId = "id_destination_longitude";
        textInputSelector = "input[name='destination']"; 
    }
    // New Suggestion Modes
    else if (window.mapClickMode === "suggest_origin") {
        markerKey = "originMarker";
        iconToUse = originIcon;
        latInputId = "suggest_origin_latitude";
        lonInputId = "suggest_origin_longitude";
        textInputSelector = "#suggest_origin"; 
    }
    else if (window.mapClickMode === "suggest_destination") {
        markerKey = "destinationMarker";
        iconToUse = destIcon;
        latInputId = "suggest_destination_latitude";
        lonInputId = "suggest_destination_longitude";
        textInputSelector = "#suggest_destination"; 
    }

    if (window[markerKey]) {
      try { window.map.removeLayer(window[markerKey]); } catch {}
    }

    window[markerKey] = L.marker([lat, lng], {icon: iconToUse}).addTo(window.map);

    const latInput = parent.document.getElementById(latInputId);
    const lonInput = parent.document.getElementById(lonInputId);
    const textInput = parent.document.querySelector(textInputSelector);
    
    if (latInput && lonInput) {
      latInput.value = lat.toFixed(6);
      lonInput.value = lng.toFixed(6);
      
      fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=" + lat + "&lon=" + lng)
        .then(r => r.json())
        .then(d => { 
            if(textInput) textInput.value = d.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`; 
        })
        .catch(() => { 
            if(textInput) textInput.value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`; 
        });
    }

    window.mapClickMode = null;
  });
}

initFoliumMap();
"""

    m.get_root().html.add_child(folium.Element(f"<script>{click_js}</script>"))
    map_html = m._repr_html_()

    # Get saved routes for the user or session
    saved_routes = []
    if request.user.is_authenticated:
        saved_routes = SavedRoute.objects.filter(user=request.user)

    context = {
        'form': form,
        'suggestion_form': suggestion_form,
        'map': '',  # Folium map disabled - using Mapbox only
        'all_routes': suggested_qs,
        'saved_routes': saved_routes,
        'success_message': success_message,
        'error_message': error_message,
        'get_origin_text': get_origin_text,
        'get_destination_text': get_dest_text,
        'search_origin': origin_q,
        'search_destination': dest_q,
        'search_transport_type': transport_q,
        'search_jeepney_code': code_q,
        'calculated_fare': calculated_fare,
        'calculated_regular_fare': calculated_regular_fare,
        'calculated_student_fare': calculated_student_fare,
        'calculated_distance': calculated_distance,
        'calculated_time': calculated_time,
        # Map configuration
        'google_maps_api_key': GOOGLE_MAPS_API_KEY,
        'mapbox_access_token': MAPBOX_ACCESS_TOKEN,
        'map_center_lat': center_lat,
        'map_center_lon': center_lon,
        'origin_lat': current_origin_lat,
        'origin_lon': current_origin_lon,
        'dest_lat': current_dest_lat,
        'dest_lon': current_dest_lon,
    }

    return render(request, 'route_input/index.html', context)


def _get_coords_from_request_data(address_text):
    """Helper to geocode text from POST data, with fallback."""
    if not address_text:
        return None, None, "Address text was empty."
    
    # Try geocoding the full text
    geo_result = cached_geocode(address_text)
    if geo_result:
        # cached_geocode returns a tuple (lat, lon, address)
        return geo_result[0], geo_result[1], None
    
    # Fallback/Error
    logger.warning("Could not geocode address during POST: %s", address_text)
    return None, None, f"Could not find coordinates for: {address_text}. Please pin it on the map."


@require_POST
def plan_route(request):
    """Endpoint to handle route planning + saving. Expects CSRF token if called from JS."""
    form = RouteForm(request.POST)
    if not form.is_valid():
        return render(request, 'route_input/index.html', {'form': form, 'error_message': 'Please check your inputs.'})

    route_instance = form.save(commit=False)

    post_origin_lat = request.POST.get('origin_latitude')
    post_origin_lon = request.POST.get('origin_longitude')
    post_dest_lat = request.POST.get('destination_latitude')
    post_dest_lon = request.POST.get('destination_longitude')

    # --- FIX 1: Handle Origin Geocoding ---
    if post_origin_lat and post_origin_lon:
        route_instance.origin_latitude = _parse_decimal(post_origin_lat)
        route_instance.origin_longitude = _parse_decimal(post_origin_lon)
    else:
        location_data = cached_geocode(route_instance.origin)
        if location_data:
            route_instance.origin_latitude = Decimal(str(location_data[0]))
            route_instance.origin_longitude = Decimal(str(location_data[1]))
        else:
            return render(request, 'route_input/index.html', {
                'form': form, 
                'error_message': f'Could not find coordinates for origin: {route_instance.origin}'
            })

    # --- FIX 2: Handle Destination Geocoding (This was missing!) ---
    if post_dest_lat and post_dest_lon:
        route_instance.destination_latitude = _parse_decimal(post_dest_lat)
        route_instance.destination_longitude = _parse_decimal(post_dest_lon)
    else:
        location_data = cached_geocode(route_instance.destination)
        if location_data:
            route_instance.destination_latitude = Decimal(str(location_data[0]))
            route_instance.destination_longitude = Decimal(str(location_data[1]))
        else:
            return render(request, 'route_input/index.html', {
                'form': form, 
                'error_message': f'Could not find coordinates for destination: {route_instance.destination}'
            })

    if all([route_instance.origin_latitude, route_instance.destination_latitude]):
        # Try Google Maps first for route calculation
        distance_km = None
        travel_minutes = None
        path_coords = None
        
        if GOOGLE_MAPS_API_KEY:
            driving_route = get_google_route(
                route_instance.origin_latitude, route_instance.origin_longitude,
                route_instance.destination_latitude, route_instance.destination_longitude,
                mode='driving'
            )
            if driving_route:
                distance_km = Decimal(str(driving_route['distance_km']))
                travel_minutes = Decimal(str(driving_route['duration_minutes']))
                path_coords = driving_route['path_coords']
        
        # Fallback to ORS if Google didn't work
        if distance_km is None:
            distance_km, travel_minutes, route_geojson = get_route_and_calculate(
                route_instance.origin_latitude, route_instance.origin_longitude,
                route_instance.destination_latitude, route_instance.destination_longitude,
                route_instance.transport_type
            )
            if distance_km is not None and route_geojson:
                store_route_path(route_instance, route_geojson)
        else:
            # Store Google Maps path
            if path_coords:
                route_instance.route_path_coords = json.dumps(path_coords)
        
        # Set distance, time, and fare
        if distance_km is not None:
            route_instance.distance_km = distance_km
            route_instance.travel_time_minutes = travel_minutes
            route_instance.fare = calculate_fare(route_instance.transport_type, distance_km, travel_minutes)
        else:
            # Final fallback: geodesic calculation
            d_km, t_min = calculate_distance_and_time(route_instance.origin_latitude, route_instance.origin_longitude, route_instance.destination_latitude, route_instance.destination_longitude)
            route_instance.distance_km = d_km
            route_instance.travel_time_minutes = t_min
            route_instance.fare = calculate_fare(route_instance.transport_type, d_km, t_min)

    # --- THIS IS THE FIXED CODE ---
    if route_instance.transport_type != 'Jeepney':
        route_instance.code = None
    else:
        route_instance.code = request.POST.get('code')

    # The route is now calculated and stored in 'route_instance' in memory.
    # ... (comments) ...
    # This block is now UN-INDENTED and will run for ALL transport types
    base_url = reverse('routes_page')
    query_params = f"origin_latitude={route_instance.origin_latitude}&origin_longitude={route_instance.origin_longitude}&origin_text={route_instance.origin}&destination_latitude={route_instance.destination_latitude}&destination_longitude={route_instance.destination_longitude}&destination_text={route_instance.destination}&transport_type={route_instance.transport_type}"
    return redirect(f"{base_url}?{query_params}")

# --- THIS IS THE CORRECTED FUNCTION ---
@require_POST
@login_required
def suggest_route(request):
    form = JeepneySuggestionForm(request.POST)
    if not form.is_valid():
        # If form is invalid, we can't just render the simple page.
        # We must redirect back with an error flag, or (better)
        # just log the error and redirect. For simplicity, we'll redirect.
        # A full solution would use Django messages framework.
        logger.warning(f"Invalid suggest_route form submission: {form.errors}")
        return redirect('routes_page') # Redirect back

    # --- START NEW LOGIC ---
    route_instance = form.save(commit=False)
    
    # Manually set transport_type since it's not in the suggestion form
    route_instance.transport_type = 'Jeepney'

    # Geocode Origin
    origin_lat, origin_lon, err = _get_coords_from_request_data(route_instance.origin)
    if err:
        # We can't geocode the origin. We should stop here.
        # In a full app, you'd send an error message. For now, we'll log and redirect.
        logger.warning(f"Could not geocode suggested origin: {route_instance.origin}")
        return redirect('routes_page')
    route_instance.origin_latitude = origin_lat
    route_instance.origin_longitude = origin_lon

    # Geocode Destination
    dest_lat, dest_lon, err = _get_coords_from_request_data(route_instance.destination)
    if err:
        logger.warning(f"Could not geocode suggested destination: {route_instance.destination}")
        return redirect('routes_page')
    route_instance.destination_latitude = dest_lat
    route_instance.destination_longitude = dest_lon

    # Get route path and details (Google Maps primary, ORS fallback)
    distance_km = None
    travel_minutes = None
    path_coords = None
    route_geojson = None
    
    # Try Google Maps first
    if GOOGLE_MAPS_API_KEY:
        driving_route = get_google_route(
            route_instance.origin_latitude, route_instance.origin_longitude,
            route_instance.destination_latitude, route_instance.destination_longitude,
            mode='driving'
        )
        if driving_route:
            distance_km = Decimal(str(driving_route['distance_km']))
            travel_minutes = Decimal(str(driving_route['duration_minutes']))
            path_coords = driving_route['path_coords']
    
    # Fallback to ORS if Google didn't work
    if distance_km is None:
        distance_km, travel_minutes, route_geojson = get_route_and_calculate(
            route_instance.origin_latitude, route_instance.origin_longitude,
            route_instance.destination_latitude, route_instance.destination_longitude,
            route_instance.transport_type
        )
    
    # Save the calculated details
    if distance_km is not None:
        route_instance.distance_km = distance_km
        route_instance.travel_time_minutes = travel_minutes
        route_instance.fare = calculate_fare(route_instance.transport_type, distance_km, travel_minutes)
    
    # Store path coords
    if path_coords:
        route_instance.route_path_coords = json.dumps(path_coords)
    elif route_geojson:
        store_route_path(route_instance, route_geojson)
    
    # Now, save the complete object to the database
    try:
        route_instance.save()
        logger.info(f"New suggested route saved: {route_instance.code} from {route_instance.origin} to {route_instance.destination}")
    except DatabaseError as e:
        logger.error(f"Database error saving suggested route: {e}")
        # We would handle this error more gracefully in a full app
    
    return redirect('routes_page')


# --- THIS IS THE FIXED FUNCTION ---
@require_POST
@login_required
def save_current_route(request):
    origin = request.POST.get('origin')
    destination = request.POST.get('destination')
    transport_type = request.POST.get('transport_type')
    code = request.POST.get('code')
    fare_val = request.POST.get('fare')
    notes = request.POST.get('notes')

    origin_lat = _parse_decimal(request.POST.get('origin_latitude'))
    origin_lon = _parse_decimal(request.POST.get('origin_longitude'))
    dest_lat = _parse_decimal(request.POST.get('destination_latitude'))
    dest_lon = _parse_decimal(request.POST.get('destination_longitude'))

    # --- Try to get route path (Google Maps primary, ORS fallback) ---
    route_geojson = None
    path_coords = None
    
    # Try Google Maps first
    if GOOGLE_MAPS_API_KEY:
        driving_route = get_google_route(origin_lat, origin_lon, dest_lat, dest_lon, mode='driving')
        if driving_route and driving_route.get('path_coords'):
            path_coords = driving_route['path_coords']
    
    # Fallback to ORS if Google didn't work
    if not path_coords:
        _, _, route_geojson = get_route_and_calculate(
            origin_lat, origin_lon, dest_lat, dest_lon, transport_type
        )

    # Try to find a matching base route, but it's okay if it's not found
    route = Route.objects.filter(Q(origin=origin) & Q(destination=destination) & Q(transport_type=transport_type) & Q(code=code)).first()
    
    saved = SavedRoute.objects.create(
        user=request.user if request.user.is_authenticated else None,
        session_key=request.session.session_key or _get_session_key(request),
        original_route=route,
        origin=origin,
        destination=destination,
        
        origin_latitude=origin_lat,
        origin_longitude=origin_lon,
        destination_latitude=dest_lat,
        destination_longitude=dest_lon,

        transport_type=transport_type,
        code=code,
        fare=_parse_decimal(fare_val or 0),
        notes=notes or ""
    )

    # --- Store the path on the saved instance ---
    if path_coords:
        # Store Google Maps path directly
        saved.route_path_coords = json.dumps(path_coords)
        saved.save()
    elif route_geojson:
        # Store ORS path
        store_route_path(saved, route_geojson)
        saved.save()

    return JsonResponse({"message": "Route saved successfully!", "id": saved.id})



@require_POST
@login_required
def save_suggested_route(request):
    route_id = request.POST.get('route_id')
    if not route_id: return JsonResponse({'error': 'route_id required'}, status=400)
    try: route = Route.objects.get(pk=int(route_id))
    except Route.DoesNotExist: return JsonResponse({'error': 'Route not found'}, status=404)

    saved = SavedRoute.objects.create(
        user=request.user if request.user.is_authenticated else None,
        session_key=request.session.session_key or _get_session_key(request),
        original_route=route,
        origin=route.origin,
        destination=route.destination,
        origin_latitude=route.origin_latitude,
        origin_longitude=route.origin_longitude,
        destination_latitude=route.destination_latitude,
        destination_longitude=route.destination_longitude,
        transport_type=route.transport_type,
        code=route.code,
        fare=route.fare or 0,
        notes=route.notes or "",
        route_path_coords=route.route_path_coords
    )
    return JsonResponse({"message": "Suggested route saved!", "id": saved.id})


@require_POST
@login_required
def delete_saved_route(request):
    saved_id = request.POST.get('saved_id')
    if not saved_id: return JsonResponse({'success': False, 'error': 'saved_id required.'}, status=400)
    try: saved = SavedRoute.objects.get(pk=int(saved_id))
    except (SavedRoute.DoesNotExist, ValueError): return JsonResponse({'success': False, 'error': 'Not found.'}, status=404)

    if (request.user.is_authenticated and saved.user != request.user) or \
       (not request.user.is_authenticated and saved.session_key != (request.session.session_key or _get_session_key(request))):
        return JsonResponse({'success': False, 'error': 'Forbidden.'}, status=403)

    saved.delete()
    return JsonResponse({'success': True})


@require_POST
def save_route_ajax(request):
    try:
        data = request.POST
        route = SavedRoute.objects.create(
            user=request.user if request.user.is_authenticated else None,
            origin=data.get('origin', ''),
            destination=data.get('destination', ''),
            origin_latitude=_parse_decimal(data.get('origin_latitude')),
            origin_longitude=_parse_decimal(data.get('origin_longitude')),
            destination_latitude=_parse_decimal(data.get('destination_latitude')),
            destination_longitude=_parse_decimal(data.get('destination_longitude')),
            transport_type=data.get('transport_type', 'Unknown'),
            code=data.get('code', ''),
            fare=_parse_decimal(data.get('fare') or 0)
        )
        return JsonResponse({'success': True, 'route': {'id': route.id, 'origin': route.origin, 'destination': route.destination, 'transport_type': route.transport_type, 'code': route.code, 'fare': float(route.fare or 0)}})
    except Exception as e:
        logger.exception("Error saving route via ajax")
        return JsonResponse({'success': False, 'error': str(e)})


def _get_session_key(request):
    if not request.session.session_key:
        request.session.create()
    return request.session.session_key


@require_POST
def get_route_data(request):
    try:
        data = json.loads(request.body)
        origin_lat = _parse_decimal(data.get('origin_latitude'))
        origin_lon = _parse_decimal(data.get('origin_longitude'))
        dest_lat = _parse_decimal(data.get('destination_latitude'))
        dest_lon = _parse_decimal(data.get('destination_longitude'))
        transport_type = data.get('transport_type', 'Jeepney')

        if not all([origin_lat, origin_lon, dest_lat, dest_lon]):
            return JsonResponse({'error': 'Missing coordinates.'}, status=400)

        # === GOOGLE MAPS ROUTES (PRIMARY SOURCE) ===
        google_routes = {}
        google_transit_suggestions = []
        distance_km = None
        travel_minutes = None
        path_coords = []
        route_geojson = None
        
        if GOOGLE_MAPS_API_KEY:
            # Get walking route
            walking_route = get_google_route(origin_lat, origin_lon, dest_lat, dest_lon, mode='walking')
            if walking_route:
                google_routes['walking'] = walking_route
            
            # Get driving route (PRIMARY for distance/time calculation)
            driving_route = get_google_route(origin_lat, origin_lon, dest_lat, dest_lon, mode='driving')
            if driving_route:
                google_routes['driving'] = driving_route
                # Use Google driving route as primary distance/time source
                distance_km = Decimal(str(driving_route['distance_km']))
                travel_minutes = Decimal(str(driving_route['duration_minutes']))
                path_coords = driving_route['path_coords']
            
            # Get transit route (buses, jeepneys)
            transit_route = get_google_route(origin_lat, origin_lon, dest_lat, dest_lon, mode='transit')
            if transit_route:
                google_routes['transit'] = transit_route
                
            # Get detailed transit suggestions from Google Maps
            google_transit_suggestions = get_google_transit_suggestions(origin_lat, origin_lon, dest_lat, dest_lon)

        # FALLBACK: Try ORS if Google didn't return distance/time
        if distance_km is None:
            logger.info("Google Maps unavailable, falling back to ORS...")
            ors_distance, ors_time, route_geojson = get_route_and_calculate(
                origin_lat, origin_lon, dest_lat, dest_lon, transport_type
            )
            if ors_distance is not None:
                distance_km = ors_distance
                travel_minutes = ors_time
                if route_geojson and 'features' in route_geojson and route_geojson['features']:
                    coords = route_geojson['features'][0]['geometry']['coordinates']
                    path_coords = [[coord[1], coord[0]] for coord in coords]

        # FINAL FALLBACK: Calculate straight-line distance
        if distance_km is None:
            logger.warning("Both Google and ORS unavailable, using geodesic distance...")
            from geopy.distance import geodesic
            origin_point = (float(origin_lat), float(origin_lon))
            dest_point = (float(dest_lat), float(dest_lon))
            straight_line_km = geodesic(origin_point, dest_point).km
            # Estimate road distance as 1.3x straight line (typical for urban areas)
            distance_km = Decimal(str(straight_line_km * 1.3))
            # Estimate time: average 15km/h for urban traffic
            travel_minutes = Decimal(str((float(distance_km) / 15) * 60))
            # Simple line path
            path_coords = [
                [float(origin_lat), float(origin_lon)],
                [float(dest_lat), float(dest_lon)]
            ]
            logger.info(f"Geodesic fallback: {distance_km:.2f}km, {travel_minutes:.1f}min")

        # Calculate fares (both regular and student for Jeepneys)
        regular_fare = calculate_fare(transport_type, distance_km, travel_minutes, is_student=False)
        student_fare = calculate_fare(transport_type, distance_km, travel_minutes, is_student=True)
        
        # Get fare breakdown for display
        fare_breakdown = get_fare_breakdown(distance_km) if transport_type == 'Jeepney' else None

        # === JEEPNEY CODE SUGGESTIONS (PRIMARY: Local Data, FALLBACK: Google Maps) ===
        # Use LOCAL Cebu jeepney data for specific codes like 12L, 04H, etc.
        jeepney_suggestions = find_matching_jeepney_codes(
            float(origin_lat), float(origin_lon), 
            float(dest_lat), float(dest_lon),
            threshold_km=1.2  # Search within 1.2km radius
        )
        
        # If local data found jeepney routes, use them as primary
        if jeepney_suggestions:
            logger.info(f"Found {len(jeepney_suggestions)} local jeepney routes")
            alternatives = jeepney_suggestions
        else:
            # Fallback to Google Maps transit suggestions
            logger.info("No local jeepney routes found, using Google Maps transit")
            alternatives = google_transit_suggestions if google_transit_suggestions else []

        # Send all the data back to the JavaScript
        return JsonResponse({
            'success': True,
            'distance_km': float(distance_km),
            'travel_time_minutes': float(travel_minutes),
            'fare': float(regular_fare) if regular_fare else 0,
            'regular_fare': float(regular_fare) if regular_fare else 0,
            'student_fare': float(student_fare) if student_fare else 0,
            'fare_breakdown': fare_breakdown,
            'path_coords': path_coords,
            'alternatives': alternatives,
            'jeepney_codes': [s.get('code') or f"{s.get('code_1', '')} → {s.get('code_2', '')}" for s in alternatives if s.get('source') == 'local_data'],
            'google_routes': google_routes,
            'has_google_api': bool(GOOGLE_MAPS_API_KEY),
            'has_local_jeepney_data': len(jeepney_suggestions) > 0
        })

    except Exception as e:
        logger.error(f"Error in get_route_data: {e}")
        import traceback
        logger.error(traceback.format_exc())
        return JsonResponse({'error': str(e)}, status=500)
    
# --- SMART SUGGESTION HELPERS ---

def get_nearby_routes(point, threshold_km=1.0):
    """
    DB-OPTIMIZED: Returns a list of routes within threshold_km of a point.
    Uses Database filtering for the bounding box.
    
    Improved accuracy:
    - Increased threshold to 1.0km for better coverage
    - Better handling of edge cases
    """
    user_lat, user_lon = point
    # Increase buffer for wider search (~1.5km in each direction)
    lat_buffer = 0.015 
    lon_buffer = 0.015 

    # 1. Database Query: Bounding Box (Much faster than Python loop)
    # Find all landmarks roughly within the area
    nearby_landmarks = Landmark.objects.filter(
        latitude__range=(user_lat - lat_buffer, user_lat + lat_buffer),
        longitude__range=(user_lon - lon_buffer, user_lon + lon_buffer)
    )

    nearby_routes_map = {} 

    for l in nearby_landmarks:
        l_coords = (float(l.latitude), float(l.longitude))
        
        # 2. Precise Distance Check
        dist = geodesic(point, l_coords).km
        if dist <= threshold_km:
            
            # 3. Find routes serving this landmark (Reverse lookup via RouteStop)
            # select_related fetches the Route object in the same query
            stops = RouteStop.objects.filter(landmark=l).select_related('route')
            
            for stop in stops:
                code = stop.route.code
                
                # Keep the closest stop for this specific route
                if code not in nearby_routes_map or dist < nearby_routes_map[code]['dist_km']:
                    nearby_routes_map[code] = {
                        'code': code,
                        'stop': l.name,
                        'coords': l_coords,
                        'dist_km': dist,
                        'description': stop.route.description # Needed for find_best_jeepneys
                    }

    return list(nearby_routes_map.values())

def find_best_jeepneys(origin_lat, origin_lon, dest_lat, dest_lon):
    """
    Finds Direct Routes AND 1-Transfer Routes using DB models.
    Includes fare calculation based on official Cebu fare matrix.
    """
    suggestions = []
    try:
        user_origin = (float(origin_lat), float(origin_lon))
        user_dest = (float(dest_lat), float(dest_lon))
    except (ValueError, TypeError):
        return []

    # Get candidate routes (now using DB) with larger threshold
    routes_at_origin = get_nearby_routes(user_origin, threshold_km=1.0)
    routes_at_dest = get_nearby_routes(user_dest, threshold_km=1.0)
    
    # Pre-fetch FULL paths for relevant routes to minimize DB hits during logic
    relevant_codes = {r['code'] for r in routes_at_origin + routes_at_dest}
    
    # Build a map: code -> list of landmark names in order
    # This query gets all stops for all relevant routes in one go
    all_stops = RouteStop.objects.filter(route__code__in=relevant_codes)\
                                 .select_related('route', 'landmark')\
                                 .order_by('route', 'order')
    
    route_paths_map = {}
    for stop in all_stops:
        if stop.route.code not in route_paths_map:
            route_paths_map[stop.route.code] = []
        route_paths_map[stop.route.code].append(stop.landmark.name)

    # --- STRATEGY A: DIRECT ROUTES ---
    for start_r in routes_at_origin:
        for end_r in routes_at_dest:
            if start_r['code'] == end_r['code']:
                path = route_paths_map.get(start_r['code'], [])
                try:
                    start_idx = path.index(start_r['stop'])
                    end_idx = path.index(end_r['stop'])
                    
                    if start_idx < end_idx:
                        # Calculate distance between board and alight points
                        ride_dist = geodesic(start_r['coords'], end_r['coords']).km
                        
                        # Calculate fare using official matrix
                        regular_fare = calculate_fare('Jeepney', ride_dist, None, is_student=False)
                        student_fare = calculate_fare('Jeepney', ride_dist, None, is_student=True)
                        
                        suggestions.append({
                            'type': 'direct',
                            'code': start_r['code'],
                            'description': start_r['description'],
                            'board_at': start_r['stop'],
                            'alight_at': end_r['stop'],
                            'walk_dist': f"{start_r['dist_km']*1000:.0f}m",
                            'walk_dist_dest': f"{end_r['dist_km']*1000:.0f}m",
                            'board_coords': start_r['coords'],
                            'alight_coords': end_r['coords'],
                            'origin_coords': user_origin,
                            'dest_coords': user_dest,
                            'ride_distance_km': round(ride_dist, 2),
                            'regular_fare': f"₱{regular_fare:.2f}" if regular_fare else "N/A",
                            'student_fare': f"₱{student_fare:.2f}" if student_fare else "N/A"
                        })
                except ValueError: continue

    if len(suggestions) > 0:
        # Sort by walking distance (prefer less walking)
        suggestions.sort(key=lambda x: float(x['walk_dist'].replace('m', '')))
        return suggestions[:5]

    # --- STRATEGY B: 1-TRANSFER ROUTES ---
    # Need landmark cache for transfer coordinates
    # We only need coordinates for potential transfer points
    landmark_coords_cache = {} 

    for start_r in routes_at_origin:
        path_a = route_paths_map.get(start_r['code'], [])
        set_path_a = set(path_a)

        for end_r in routes_at_dest:
            if start_r['code'] == end_r['code']: continue 

            path_b = route_paths_map.get(end_r['code'], [])
            common_stops = set_path_a.intersection(path_b)

            if common_stops:
                valid_transfer = None
                try:
                    idx_board_a = path_a.index(start_r['stop'])
                    # Check stops strictly AFTER boarding
                    for stop in path_a[idx_board_a+1:]:
                        if stop in common_stops:
                            idx_transfer_b = path_b.index(stop)
                            idx_drop_b = path_b.index(end_r['stop'])
                            if idx_transfer_b < idx_drop_b:
                                valid_transfer = stop
                                break 
                except ValueError: continue

                if valid_transfer:
                    # Fetch coordinate for transfer point if not cached
                    if valid_transfer not in landmark_coords_cache:
                        l = Landmark.objects.filter(name=valid_transfer).first()
                        if l: landmark_coords_cache[valid_transfer] = (float(l.latitude), float(l.longitude))
                    
                    if valid_transfer in landmark_coords_cache:
                        transfer_coords = landmark_coords_cache[valid_transfer]
                        
                        # Calculate distances for each leg
                        leg1_dist = geodesic(start_r['coords'], transfer_coords).km
                        leg2_dist = geodesic(transfer_coords, end_r['coords']).km
                        
                        # Calculate fares for each leg
                        leg1_regular = calculate_fare('Jeepney', leg1_dist, None, is_student=False)
                        leg1_student = calculate_fare('Jeepney', leg1_dist, None, is_student=True)
                        leg2_regular = calculate_fare('Jeepney', leg2_dist, None, is_student=False)
                        leg2_student = calculate_fare('Jeepney', leg2_dist, None, is_student=True)
                        
                        total_regular = (leg1_regular or Decimal('0')) + (leg2_regular or Decimal('0'))
                        total_student = (leg1_student or Decimal('0')) + (leg2_student or Decimal('0'))
                        
                        suggestions.append({
                            'type': 'transfer',
                            'code_1': start_r['code'],
                            'code_2': end_r['code'],
                            'description': f"Transfer at {valid_transfer}",
                            'board_at': start_r['stop'],
                            'transfer_at': valid_transfer,
                            'alight_at': end_r['stop'],
                            'walk_dist': f"{start_r['dist_km']*1000:.0f}m",
                            'walk_dist_dest': f"{end_r['dist_km']*1000:.0f}m",
                            'board_coords': start_r['coords'],
                            'transfer_coords': transfer_coords,
                            'alight_coords': end_r['coords'],
                            'origin_coords': user_origin,
                            'dest_coords': user_dest,
                            'leg1_distance_km': round(leg1_dist, 2),
                            'leg2_distance_km': round(leg2_dist, 2),
                            'total_distance_km': round(leg1_dist + leg2_dist, 2),
                            'regular_fare': f"₱{total_regular:.2f}",
                            'student_fare': f"₱{total_student:.2f}",
                            'fare_breakdown': {
                                'leg1_regular': f"₱{leg1_regular:.2f}" if leg1_regular else "N/A",
                                'leg1_student': f"₱{leg1_student:.2f}" if leg1_student else "N/A",
                                'leg2_regular': f"₱{leg2_regular:.2f}" if leg2_regular else "N/A",
                                'leg2_student': f"₱{leg2_student:.2f}" if leg2_student else "N/A"
                            }
                        })
                        if len(suggestions) >= 5: return suggestions

    return suggestions

@require_GET
def get_jeep_codes(request):
    """Returns list of available jeepney codes from the database."""
    # Query the DB instead of the hardcoded list
    codes = JeepneyRoute.objects.values_list('code', flat=True).order_by('code')
    return JsonResponse({'codes': list(codes)})

@require_GET
def get_jeepney_route_details(request):
    """Returns the full path sequence for a specific jeepney code, snapped to roads using Mapbox."""
    code = request.GET.get('code')
    if not code:
        return JsonResponse({'error': 'Code required'}, status=400)
    
    try:
        route = JeepneyRoute.objects.get(code=code)
        # Get all stops in correct order
        stops = RouteStop.objects.filter(route=route).select_related('landmark').order_by('order')
        
        # 1. Prepare Stops for Markers (Frontend)
        stops_data = []
        coords_for_routing = []  # Mapbox expects "lon,lat"
        
        for stop in stops:
            lat = float(stop.landmark.latitude)
            lng = float(stop.landmark.longitude)
            stops_data.append({
                'lat': lat,
                'lng': lng,
                'name': stop.landmark.name
            })
            coords_for_routing.append(f"{lng},{lat}")

        # 2. Get Actual Road Path from Mapbox Directions API (or Cache)
        route_geometry = []
        
        # Try to get from cache first to save API calls
        cache_key = f"jeep_route_poly:{code}"
        cached_geo = cache.get(cache_key)

        if cached_geo:
            route_geometry = cached_geo
        else:
            # Use Mapbox Directions API
            mapbox_token = getattr(settings, 'MAPBOX_ACCESS_TOKEN', None)
            
            if mapbox_token and len(coords_for_routing) >= 2:
                try:
                    import requests
                    all_coords = []
                    
                    # Process in smaller chunks to avoid timeouts
                    # Mapbox limit is 25 waypoints, but we use smaller chunks for speed
                    chunk_size = 10
                    for i in range(0, len(coords_for_routing) - 1, chunk_size - 1):
                        chunk = coords_for_routing[i:i + chunk_size]
                        if len(chunk) < 2:
                            continue
                            
                        coords_str = ';'.join(chunk)
                        url = f"https://api.mapbox.com/directions/v5/mapbox/driving/{coords_str}?geometries=geojson&overview=full&access_token={mapbox_token}"
                        
                        response = requests.get(url, timeout=10)
                        data = response.json()
                        
                        if 'routes' in data and len(data['routes']) > 0:
                            raw_coords = data['routes'][0]['geometry']['coordinates']
                            # Convert [lon, lat] -> [lat, lon] for frontend
                            chunk_geometry = [[c[1], c[0]] for c in raw_coords]
                            # Skip first point of subsequent chunks to avoid duplicates
                            if all_coords:
                                all_coords.extend(chunk_geometry[1:])
                            else:
                                all_coords.extend(chunk_geometry)
                    
                    if all_coords:
                        route_geometry = all_coords
                        # Cache the result for 7 days
                        cache.set(cache_key, route_geometry, timeout=604800)
                    else:
                        # Fallback to straight lines
                        route_geometry = [[s['lat'], s['lng']] for s in stops_data]
                        
                except Exception as e:
                    logger.error(f"Mapbox Directions Error for route {code}: {e}")
                    # Fallback: If Mapbox fails, just use straight lines
                    route_geometry = [[s['lat'], s['lng']] for s in stops_data]
            else:
                # Fallback if no Mapbox token or not enough points
                route_geometry = [[s['lat'], s['lng']] for s in stops_data]

        return JsonResponse({
            'code': route.code,
            'description': route.description,
            'stops': stops_data,       # List of landmarks (for Pin markers)
            'geometry': route_geometry # Detailed road path (for the Orange Line)
        })

    except JeepneyRoute.DoesNotExist:
        return JsonResponse({'error': 'Route not found'}, status=404)
       
@require_POST
def get_segment_path(request):
    """Calculates a path segment (walking or driving) for visualization."""
    try:
        data = json.loads(request.body)
        start = data.get('start')
        end = data.get('end')
        mode = data.get('mode')

        if not start or not end:
            return JsonResponse({'error': 'Missing coordinates'}, status=400)

        profile = 'foot-walking' if mode == 'walking' else 'driving-car'

        route_geojson = get_route_geojson_cached(
            start_lat=start[0], start_lon=start[1],
            end_lat=end[0], end_lon=end[1],
            profile=profile
        )

        path_coords = []
        if route_geojson and 'features' in route_geojson:
             coords = route_geojson['features'][0]['geometry']['coordinates']
             path_coords = [[c[1], c[0]] for c in coords]

        return JsonResponse({'path_coords': path_coords})
    except Exception as e:
        return JsonResponse({'error': str(e)}, status=500)
    
def build_landmark_index():
    """
    Builds a reverse lookup dictionary mapping landmarks to the routes that serve them.
    This runs once when the module is loaded.
    """
    global LANDMARK_TO_ROUTES
    if LANDMARK_TO_ROUTES: return  # Already built

    for code, data in JEEPNEY_ROUTES.items():
        for stop_name in data['path']:
            if stop_name not in LANDMARK_TO_ROUTES:
                LANDMARK_TO_ROUTES[stop_name] = []
            LANDMARK_TO_ROUTES[stop_name].append(code)
build_landmark_index()


def logout_view(request):
    logout(request)
    return redirect('/')