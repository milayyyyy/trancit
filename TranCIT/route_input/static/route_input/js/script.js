document.addEventListener('DOMContentLoaded', () => {
    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => document.querySelectorAll(sel);

    const routeForm = $('#routeForm');
    const originInput = $('#id_origin');
    const destinationInput = $('#id_destination');
    const suggestionsContainer = $('#destinationSuggestions');
    const transportSelect = $('#id_transport_type');
    const calculatedFareEl = $('#calculatedFare');
    const calculatedStudentFareEl = $('#calculatedStudentFare');
    const calculatedTimeEl = $('#calculatedTime');
    const calculatedDistanceEl = $('#calculatedDistance');
    const calculatedTransportEl = $('#calculatedTransport');
    const alternativeRoutesContainer = $('#alternativeRoutesContainer');
    const alternativeRoutesList = $('#alternativeRoutesList');
    const fareInput = $('#id_fare');
    const distInput = $('#id_distance_km');
    const timeInput = $('#id_travel_time_minutes');
    const originLat = $('#id_origin_latitude');
    const originLon = $('#id_origin_longitude');
    const destLat = $('#id_destination_latitude');
    const destLon = $('#id_destination_longitude');
    const codeInput = $('#id_code'); 
    const notesInput = $('#id_notes');
    const detectBtn = $('#detectLocationBtn');
    const saveMyRouteBtn = $('#saveMyRouteBtn');
    const pinOriginBtn = $('#pinOriginBtn');
    const pinDestinationBtn = $('#pinDestinationBtn');
    const navigateBtn = $('#navigateBtn');
    const resetFormBtn = $('#resetFormBtn');
    const topNavSearch = $('#topNavSearch');
    const topNavSuggestions = $('#topNavSuggestions');
    const clearSearchBtn = $('#clearSearchBtn');

    // === ROUTE EXPLORER LOGIC ===
    const modePlanBtn = $('#modePlanBtn');
    const modeExploreBtn = $('#modeExploreBtn');
    const modeSuggestionsBtn = $('#modeSuggestionsBtn');
    const planSection = $('#planRouteSection');
    const exploreSection = $('#routeExplorerSection');
    const suggestionsSection = $('#jeepneySuggestionsSection');
    const explorerSelect = $('#explorerCodeSelect');
    const explorerDetails = $('#explorerDetails');
    const expCodeDisplay = $('#expCodeDisplay');
    const expDescDisplay = $('#expDescDisplay');
    const expStopCount = $('#expStopCount');
    const suggestionsSearchInput = $('#suggestionsSearchInput');

    // === SUGGESTION FORM HANDLERS ===
    const pinSuggestOriginBtn = $('#pinSuggestOriginBtn');
    const pinSuggestDestBtn = $('#pinSuggestDestBtn');
    const detectSuggestBtn = $('#detectSuggestLocationBtn');
    const suggestOriginInput = $('#suggest_origin');
    const suggestOriginLat = $('#suggest_origin_latitude');
    const suggestOriginLon = $('#suggest_origin_longitude');
    const suggestRouteForm = $('#suggestRouteForm');

    // === SUGGESTION FORM RESET LOGIC ===
    const resetSuggestBtn = $('#resetSuggestBtn');
    const suggestCodeSelect = $('#suggest_code');
    const suggestNotesInput = $('#suggest_notes');
    
    // --- MODIFICATION: Added selector for the new swap button --- //
    const swapLocationsBtn = $('#swapLocationsBtn');

    const helpBtn = $('#helpBtn');
    const tutorialOverlay = $('#tutorialOverlay');
    const tutorialTitle = $('#tutorialTitle');
    const tutorialText = $('#tutorialText');
    const tutorialSteps = $('#tutorialSteps');
    const tutorialIndicator = $('#tutorialIndicator');
    const nextTutorialBtn = $('#nextTutorial');
    const skipTutorialBtn = $('#skipTutorial');

    // === MAPBOX VARIABLES ===
    let mapboxMap = null;
    let mapboxOriginMarker = null;
    let mapboxDestMarker = null;
    let mapboxClickMode = null;
    let mapboxRouteLayerId = 'route-line';
    let mapboxAltMarkers = [];

    // Legacy Google Maps / Folium support (fallback)
    let googleMap = null;
    let directionsService = null;
    let directionsRenderer = null;
    let originMarker = null;
    let destMarker = null;
    let mapClickMode = null;
    let currentRoutePolylines = [];
    let currentAltMarkers = [];

    // Legacy Folium support (fallback)
    const mapIframe = $('#map-container iframe');
    let foliumMap; 
    let L_Leaflet; 
    
    // State Variables
    let currentRouteLayer = null;   
    let currentActiveButton = null; 
    let currentViewedBtn = null; // Track active view button for suggestions

    const csrftoken = document.cookie.split('; ').find(r => r.startsWith('csrftoken='))?.split('=')[1];

    const alertMsg = (msg) => typeof showNotification === 'function' ? showNotification(msg) : alert(msg);
    
    const qs = (params) => new URLSearchParams(params).toString();

    // === LOCATION AUTOCOMPLETE ===
    const originSuggestions = $('#originSuggestions');
    const destSuggestions = $('#destinationSuggestions');
    let autocompleteTimeout = null;

    // Mapbox Search Box API for location suggestions (better POI coverage)
    async function searchLocations(query) {
        if (!query || query.length < 2) return [];
        
        const token = window.MAPBOX_ACCESS_TOKEN;
        if (!token) {
            console.error('No Mapbox token found');
            return [];
        }
        
        try {
            // Use Mapbox Search Box API - much better for POIs, schools, landmarks
            const sessionToken = window.mapboxSessionToken || (window.mapboxSessionToken = crypto.randomUUID());
            
            const url = `https://api.mapbox.com/search/searchbox/v1/suggest?` +
                `q=${encodeURIComponent(query)}` +
                `&access_token=${token}` +
                `&session_token=${sessionToken}` +
                `&country=PH` +
                `&proximity=123.8854,10.3157` +  // Cebu City center
                `&bbox=123.7,10.2,124.1,10.5` +  // Cebu metro area
                `&language=en` +
                `&types=poi,address,street,place,neighborhood,locality` +
                `&limit=10`;
            
            const response = await fetch(url);
            const data = await response.json();
            
            if (!data.suggestions || data.suggestions.length === 0) {
                // Fallback: Try with "Cebu" appended
                const fallbackUrl = `https://api.mapbox.com/search/searchbox/v1/suggest?` +
                    `q=${encodeURIComponent(query + ' Cebu')}` +
                    `&access_token=${token}` +
                    `&session_token=${sessionToken}` +
                    `&country=PH` +
                    `&language=en` +
                    `&limit=10`;
                
                const fallbackResponse = await fetch(fallbackUrl);
                const fallbackData = await fallbackResponse.json();
                return fallbackData.suggestions || [];
            }
            
            return data.suggestions || [];
        } catch (err) {
            console.error('Search error:', err);
            return [];
        }
    }
    
    // Retrieve full location details from Mapbox Search Box API
    async function retrieveLocation(mapboxId) {
        const token = window.MAPBOX_ACCESS_TOKEN;
        const sessionToken = window.mapboxSessionToken || crypto.randomUUID();
        
        try {
            const url = `https://api.mapbox.com/search/searchbox/v1/retrieve/${mapboxId}?` +
                `access_token=${token}` +
                `&session_token=${sessionToken}`;
            
            const response = await fetch(url);
            const data = await response.json();
            
            if (data.features && data.features.length > 0) {
                return data.features[0];
            }
            return null;
        } catch (err) {
            console.error('Retrieve error:', err);
            return null;
        }
    }
    function renderSuggestions(container, results, inputField, latField, lonField) {
        if (!container) return;
        
        if (results.length === 0) {
            container.innerHTML = '<div class="location-suggestions-empty">No locations found</div>';
            container.classList.add('active');
            return;
        }
        
        // Handle both Search Box API format and Geocoding API format
        container.innerHTML = results.map(place => {
            // Search Box API format
            if (place.mapbox_id) {
                const mainText = place.name || place.place_formatted?.split(',')[0] || '';
                const subText = place.full_address || place.place_formatted || '';
                return `
                    <div class="location-suggestion-item" 
                         data-mapbox-id="${place.mapbox_id}"
                         data-name="${place.name}${place.place_formatted ? ', ' + place.place_formatted : ''}">
                        <i class="fa-solid fa-location-dot suggestion-icon"></i>
                        <div class="suggestion-text">
                            <span class="suggestion-main">${mainText}</span>
                            <span class="suggestion-sub">${subText}</span>
                        </div>
                    </div>
                `;
            }
            // Geocoding API format (fallback)
            const mainText = place.text || place.place_name?.split(',')[0] || '';
            const subText = place.place_name?.replace(mainText + ', ', '') || '';
            return `
                <div class="location-suggestion-item" 
                     data-lng="${place.center?.[0] || ''}" 
                     data-lat="${place.center?.[1] || ''}"
                     data-name="${place.place_name || ''}">
                    <i class="fa-solid fa-location-dot suggestion-icon"></i>
                    <div class="suggestion-text">
                        <span class="suggestion-main">${mainText}</span>
                        <span class="suggestion-sub">${subText}</span>
                    </div>
                </div>
            `;
        }).join('');
        
        container.classList.add('active');
        
        // Add click handlers to each suggestion
        container.querySelectorAll('.location-suggestion-item').forEach(item => {
            item.addEventListener('click', async () => {
                const mapboxId = item.dataset.mapboxId;
                let name = item.dataset.name;
                let lat, lng;
                
                // If using Search Box API, retrieve coordinates
                if (mapboxId) {
                    container.innerHTML = '<div class="location-suggestions-loading"><i class="fa-solid fa-spinner fa-spin"></i> Loading...</div>';
                    const location = await retrieveLocation(mapboxId);
                    if (location && location.geometry) {
                        lng = location.geometry.coordinates[0];
                        lat = location.geometry.coordinates[1];
                        name = location.properties?.name + (location.properties?.full_address ? ', ' + location.properties.full_address : '');
                    } else {
                        container.innerHTML = '<div class="location-suggestions-empty">Could not load location</div>';
                        return;
                    }
                } else {
                    lat = parseFloat(item.dataset.lat);
                    lng = parseFloat(item.dataset.lng);
                }
                
                // Set input value
                inputField.value = name;
                
                // Set hidden lat/lon fields
                if (latField) latField.value = lat;
                if (lonField) lonField.value = lng;
                
                // Hide suggestions
                container.classList.remove('active');
                
                // Add marker on map
                if (mapboxMap) {
                    if (inputField === originInput) {
                        addMapboxMarker(lng, lat, 'origin', name);
                    } else if (inputField === destinationInput) {
                        addMapboxMarker(lng, lat, 'destination', name);
                    }
                    
                    // Fly to location
                    mapboxMap.flyTo({ center: [lng, lat], zoom: 15 });
                }
            });
        });
    }

    function setupAutocomplete(inputField, suggestionsContainer, latField, lonField) {
        if (!inputField || !suggestionsContainer) return;
        
        inputField.addEventListener('input', (e) => {
            const query = e.target.value.trim();
            
            // Clear previous timeout
            if (autocompleteTimeout) {
                clearTimeout(autocompleteTimeout);
            }
            
            if (query.length < 2) {
                suggestionsContainer.classList.remove('active');
                return;
            }
            
            // Show loading
            suggestionsContainer.innerHTML = '<div class="location-suggestions-loading"><i class="fa-solid fa-spinner fa-spin"></i> Searching...</div>';
            suggestionsContainer.classList.add('active');
            
            // Debounce API calls
            autocompleteTimeout = setTimeout(async () => {
                const results = await searchLocations(query);
                renderSuggestions(suggestionsContainer, results, inputField, latField, lonField);
            }, 300);
        });
        
        // Hide suggestions when clicking outside
        document.addEventListener('click', (e) => {
            if (!inputField.contains(e.target) && !suggestionsContainer.contains(e.target)) {
                suggestionsContainer.classList.remove('active');
            }
        });
        
        // Hide suggestions on blur (with delay for click to register)
        inputField.addEventListener('blur', () => {
            setTimeout(() => {
                suggestionsContainer.classList.remove('active');
            }, 200);
        });
        
        // Show suggestions on focus if there's text
        inputField.addEventListener('focus', async () => {
            const query = inputField.value.trim();
            if (query.length >= 2) {
                const results = await searchLocations(query);
                renderSuggestions(suggestionsContainer, results, inputField, latField, lonField);
            }
        });
    }

    // Helper function to add markers on Mapbox map
    function addMapboxMarker(lng, lat, type, label) {
        if (!mapboxMap) return;
        
        // Remove existing marker of same type
        if (type === 'origin' && mapboxOriginMarker) {
            mapboxOriginMarker.remove();
        } else if (type === 'destination' && mapboxDestMarker) {
            mapboxDestMarker.remove();
        }
        
        // Create marker element
        const el = document.createElement('div');
        el.className = `mapbox-marker ${type}`;
        el.innerHTML = type === 'origin' ? 'A' : 'B';
        
        const marker = new mapboxgl.Marker(el)
            .setLngLat([lng, lat])
            .setPopup(new mapboxgl.Popup().setHTML(`<b>${type === 'origin' ? '📍 Start' : '🏁 Destination'}</b><br>${label}`))
            .addTo(mapboxMap);
        
        if (type === 'origin') {
            mapboxOriginMarker = marker;
        } else {
            mapboxDestMarker = marker;
        }
    }

    // Initialize autocomplete for both fields
    setupAutocomplete(originInput, originSuggestions, originLat, originLon);
    setupAutocomplete(destinationInput, destSuggestions, destLat, destLon);

    const updateURL = (params) => {
        const newUrl = `${window.location.pathname}?${qs(params)}`;
        window.history.replaceState({}, '', newUrl);
    };
    
    // === MAPBOX INITIALIZATION ===
    function initMapbox() {
        const token = window.MAPBOX_ACCESS_TOKEN;
        if (!token || token === 'YOUR_MAPBOX_TOKEN_HERE') {
            console.warn('Mapbox token not configured, falling back to Folium');
            document.getElementById('mapbox-map').style.display = 'none';
            document.getElementById('map-container').style.display = 'block';
            return;
        }
        
        mapboxgl.accessToken = token;
        
        const config = window.MAP_CONFIG || {};
        
        mapboxMap = new mapboxgl.Map({
            container: 'mapbox-map',
            style: 'mapbox://styles/mapbox/streets-v12',
            center: [config.centerLon || 123.8854, config.centerLat || 10.3157],
            zoom: 14
        });
        
        // Add navigation controls
        mapboxMap.addControl(new mapboxgl.NavigationControl(), 'bottom-right');
        mapboxMap.addControl(new mapboxgl.GeolocateControl({
            positionOptions: { enableHighAccuracy: true },
            trackUserLocation: true,
            showUserHeading: true
        }), 'bottom-right');
        
        // Wait for map to load
        mapboxMap.on('load', () => {
            console.log('✅ Mapbox initialized successfully');
            document.getElementById('map-loader').style.display = 'none';
            
            // Add initial markers if coordinates exist
            if (config.originLat && config.originLon) {
                addMapboxMarker([config.originLon, config.originLat], 'origin', config.originText || 'Origin');
            }
            if (config.destLat && config.destLon) {
                addMapboxMarker([config.destLon, config.destLat], 'destination', config.destText || 'Destination');
            }
            
            // Add route source for later use
            mapboxMap.addSource('route', {
                type: 'geojson',
                data: { type: 'FeatureCollection', features: [] }
            });
            
            mapboxMap.addLayer({
                id: 'route-line',
                type: 'line',
                source: 'route',
                layout: {
                    'line-join': 'round',
                    'line-cap': 'round'
                },
                paint: {
                    'line-color': '#16a34a',
                    'line-width': 6,
                    'line-opacity': 0.8
                }
            });
        });
        
        // Handle map clicks for pin placement
        mapboxMap.on('click', (e) => {
            if (!mapboxClickMode) return;
            
            const { lng, lat } = e.lngLat;
            handleMapboxClick(lng, lat, mapboxClickMode);
        });
    }
    
    function addMapboxMarker(coords, type, popupText) {
        // Remove existing marker of same type
        if (type === 'origin' && mapboxOriginMarker) {
            mapboxOriginMarker.remove();
        }
        if (type === 'destination' && mapboxDestMarker) {
            mapboxDestMarker.remove();
        }
        
        // Create marker element
        const el = document.createElement('div');
        el.className = `mapbox-marker ${type}`;
        el.innerHTML = type === 'origin' ? 'A' : 'B';
        
        // Create popup
        const popup = new mapboxgl.Popup({ offset: 25 })
            .setHTML(`<strong>${type === 'origin' ? '📍 Origin' : '🏁 Destination'}</strong><br>${popupText}`);
        
        // Create and add marker
        const marker = new mapboxgl.Marker(el)
            .setLngLat(coords)
            .setPopup(popup)
            .addTo(mapboxMap);
        
        if (type === 'origin') {
            mapboxOriginMarker = marker;
        } else {
            mapboxDestMarker = marker;
        }
        
        return marker;
    }
    
    function handleMapboxClick(lng, lat, mode) {
        const type = mode.includes('origin') ? 'origin' : 'destination';
        
        // Determine which inputs to update based on mode
        let latInputId, lonInputId, textInputSelector;
        
        if (mode === 'origin') {
            latInputId = 'id_origin_latitude';
            lonInputId = 'id_origin_longitude';
            textInputSelector = "input[name='origin']";
        } else if (mode === 'destination') {
            latInputId = 'id_destination_latitude';
            lonInputId = 'id_destination_longitude';
            textInputSelector = "input[name='destination']";
        } else if (mode === 'suggest_origin') {
            latInputId = 'suggest_origin_latitude';
            lonInputId = 'suggest_origin_longitude';
            textInputSelector = '#suggest_origin';
        } else if (mode === 'suggest_destination') {
            latInputId = 'suggest_destination_latitude';
            lonInputId = 'suggest_destination_longitude';
            textInputSelector = '#suggest_destination';
        }
        
        // Update hidden inputs
        const latInput = document.getElementById(latInputId);
        const lonInput = document.getElementById(lonInputId);
        const textInput = document.querySelector(textInputSelector);
        
        if (latInput && lonInput) {
            latInput.value = lat.toFixed(6);
            lonInput.value = lng.toFixed(6);
            
            // Add marker
            addMapboxMarker([lng, lat], type, `${lat.toFixed(5)}, ${lng.toFixed(5)}`);
            
            // Reverse geocode to get address
            fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lng},${lat}.json?access_token=${mapboxgl.accessToken}`)
                .then(r => r.json())
                .then(data => {
                    if (data.features && data.features.length > 0 && textInput) {
                        textInput.value = data.features[0].place_name;
                    }
                })
                .catch(() => {
                    if (textInput) textInput.value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
                });
        }
        
        // Clear click mode
        mapboxClickMode = null;
        alertMsg(`${type.charAt(0).toUpperCase() + type.slice(1)} pinned!`);
    }
    
    function setMapboxClickMode(mode) {
        mapboxClickMode = mode;
        if (mapboxMap) {
            mapboxMap.getCanvas().style.cursor = 'crosshair';
        }
    }
    
    function clearMapboxRoute() {
        if (mapboxMap && mapboxMap.getSource('route')) {
            mapboxMap.getSource('route').setData({ type: 'FeatureCollection', features: [] });
        }
        // Clear alt markers
        mapboxAltMarkers.forEach(m => m.remove());
        mapboxAltMarkers = [];
    }
    
    function drawMapboxRoute(coords, color = '#16a34a') {
        if (!mapboxMap) return;
        
        // Convert [lat, lng] to [lng, lat] for Mapbox
        const mapboxCoords = coords.map(c => [c[1], c[0]]);
        
        const geojson = {
            type: 'FeatureCollection',
            features: [{
                type: 'Feature',
                geometry: {
                    type: 'LineString',
                    coordinates: mapboxCoords
                }
            }]
        };
        
        // Add source and layer if they don't exist yet
        if (!mapboxMap.getSource('route')) {
            mapboxMap.addSource('route', {
                type: 'geojson',
                data: geojson
            });
            mapboxMap.addLayer({
                id: 'route-line',
                type: 'line',
                source: 'route',
                layout: {
                    'line-join': 'round',
                    'line-cap': 'round'
                },
                paint: {
                    'line-color': color,
                    'line-width': 6,
                    'line-opacity': 0.8
                }
            });
        } else {
            mapboxMap.getSource('route').setData(geojson);
            mapboxMap.setPaintProperty('route-line', 'line-color', color);
        }
        
        // Fit bounds to show route
        const bounds = new mapboxgl.LngLatBounds();
        mapboxCoords.forEach(coord => bounds.extend(coord));
        mapboxMap.fitBounds(bounds, { padding: 50 });
        
        console.log('✅ Route drawn on Mapbox with', mapboxCoords.length, 'points');
    }
    
    function isMapboxReady() {
        return mapboxMap !== null;
    }
    
    function isGoogleMapsReady() {
        return googleMap !== null;
    }
    
    function getMapObjects() {
        // First check Mapbox
        if (isMapboxReady()) return true;
        
        // Then check Google Maps
        if (isGoogleMapsReady()) return true;
        
        // Fallback to Folium/Leaflet
        if (foliumMap && L_Leaflet) return true; 
        if (mapIframe && mapIframe.contentWindow) {
            if (mapIframe.contentWindow.map) foliumMap = mapIframe.contentWindow.map;
            if (mapIframe.contentWindow.L) L_Leaflet = mapIframe.contentWindow.L;
        }
        return foliumMap && L_Leaflet;
    }
    
    // Initialize Mapbox when DOM is ready
    if (window.MAPBOX_ACCESS_TOKEN && window.MAPBOX_ACCESS_TOKEN !== 'YOUR_MAPBOX_TOKEN_HERE') {
        // Wait a moment to ensure DOM is ready
        setTimeout(() => {
            initMapbox();
        }, 100);
    }
    setTimeout(getMapObjects, 1500);

    function toggleNavigateButton() {
        const hasOrigin = originLat.value && originLon.value;
        const hasDestination = destLat.value && destLon.value;
        navigateBtn.disabled = !(hasOrigin && hasDestination);
        navigateBtn.style.opacity = (hasOrigin && hasDestination) ? 1 : 0.6;
        navigateBtn.style.cursor = (hasOrigin && hasDestination) ? 'pointer' : 'not-allowed';
    }
    setInterval(toggleNavigateButton, 1000);

    function syncInputsFromURL() {
        const params = new URLSearchParams(window.location.search);
        if (params.has('origin_latitude')) originLat.value = params.get('origin_latitude');
        if (params.has('origin_longitude')) originLon.value = params.get('origin_longitude');
        if (params.has('destination_latitude')) destLat.value = params.get('destination_latitude');
        if (params.has('destination_longitude')) destLon.value = params.get('destination_longitude');
        if (params.has('origin_text')) originInput.value = decodeURIComponent(params.get('origin_text'));
        if (params.has('destination_text')) destinationInput.value = decodeURIComponent(params.get('destination_text'));
        toggleNavigateButton();
    }
    syncInputsFromURL();
    window.addEventListener('load', syncInputsFromURL);

    function sendPinCommand(mode) {
        // Use Mapbox if available
        if (isMapboxReady()) {
            setMapboxClickMode(mode);
            const niceMode = mode.replace('suggest_', '').charAt(0).toUpperCase() + mode.replace('suggest_', '').slice(1);
            alertMsg(`Click anywhere on the map to set ${niceMode}`);
            return;
        }
        
        // Use Google Maps if available
        if (window.googleMap) {
            setGoogleMapClickMode(mode);
            const niceMode = mode.replace('suggest_', '').charAt(0).toUpperCase() + mode.replace('suggest_', '').slice(1);
            alertMsg(`Click anywhere on the map to set ${niceMode}`);
            return;
        }
        
        // Fallback to Folium/iframe
        const iframe = document.querySelector('#map-container iframe');
        if (!iframe?.contentWindow) return alertMsg('Map not ready yet. Please wait.');
        
        const params = new URLSearchParams(window.location.search);
        if (mode === 'origin' && destLat.value) {
            params.set('destination_latitude', destLat.value);
            params.set('destination_longitude', destLon.value);
            params.set('destination_text', destinationInput.value);
        } else if (mode === 'destination' && originLat.value) {
            params.set('origin_latitude', originLat.value);
            params.set('origin_longitude', originLon.value);
            params.set('origin_text', originInput.value);
        }
        updateURL(params);
        iframe.contentWindow.postMessage({ type: 'SET_PIN_MODE', mode }, '*');
        
        const niceMode = mode.charAt(0).toUpperCase() + mode.slice(1);
        alertMsg(`Click anywhere on the map to set ${niceMode}`);
    }
    pinOriginBtn?.addEventListener('click', () => sendPinCommand('origin'));
    pinDestinationBtn?.addEventListener('click', () => sendPinCommand('destination'));

    // === Navigate Route Logic ===
    navigateBtn?.addEventListener('click', (e) => {
        e.preventDefault();

        if (!transportSelect.value) {
            return alertMsg('Please choose a transport type.');
        }
        if (!originLat.value || !destLat.value) return alertMsg('Please pin both origin and destination.');
        if (!getMapObjects()) return alertMsg('Map is not ready yet.');

        navigateBtn.disabled = true;
        navigateBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Finding routes...';

        const routeData = {
            origin_latitude: originLat.value,
            origin_longitude: originLon.value,
            destination_latitude: destLat.value,
            destination_longitude: destLon.value,
            origin_text: originInput.value,
            destination_text: destinationInput.value,
            transport_type: transportSelect.value
        };

        fetch('/routes/get_route_data/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrftoken },
            body: JSON.stringify(routeData)
        })
        .then(r => r.json())
        .then(data => {
            if (data.error) throw new Error(data.error);

            // Store data in hidden fields
            fareInput.value = data.fare.toFixed(2);
            distInput.value = data.distance_km.toFixed(2);
            timeInput.value = data.travel_time_minutes.toFixed(2);

            // Store google routes data globally
            window.currentGoogleRoutes = data.google_routes || {};
            window.currentRouteData = routeData;
            window.currentAlternatives = data.alternatives || [];
            
            // Draw the main route on map
            console.log('About to draw route, path_coords:', data.path_coords);
            console.log('routeData:', routeData);
            drawNavigatedRoute(data.path_coords, routeData);
            console.log('Route draw function completed');
            
            // Show Google Maps route UI
            const googleRoutesContainer = document.getElementById('googleRoutesContainer');
            
            console.log('Route data received:', data);
            console.log('Google routes:', data.google_routes);
            console.log('Has Google API:', data.has_google_api);
            
            // Always show the route UI if we have data
            if (data.distance_km && data.travel_time_minutes) {
                googleRoutesContainer.style.display = 'block';
                
                // Initialize the UI with route data
                initializeRouteUI(data);
            } else {
                googleRoutesContainer.style.display = 'none';
                alertMsg('Route calculated! View the path on the map.');
            }

            if (saveMyRouteBtn) saveMyRouteBtn.disabled = false;
        })
        .catch(err => {
            console.error(err);
            alertMsg(`Error: ${err.message}`);
        })
        .finally(() => {
            navigateBtn.disabled = false;
            navigateBtn.innerHTML = '<i class="fa-solid fa-route"></i> Navigate Route';
        });
    });

    // === GOOGLE MAPS ROUTE UI FUNCTIONS ===
    
    function initializeRouteUI(data) {
        const googleRoutes = data.google_routes || {};
        const alternatives = data.alternatives || [];
        
        console.log('Initializing Route UI with:', { googleRoutes, alternatives, data });
        
        // Setup route mode tabs
        setupRouteModeTabs(googleRoutes, data);
        
        // Determine which mode has data
        let defaultMode = 'transit';
        if (googleRoutes.transit) {
            defaultMode = 'transit';
        } else if (googleRoutes.driving) {
            defaultMode = 'driving';
        } else if (googleRoutes.walking) {
            defaultMode = 'walking';
        }
        
        // If we have google routes, use them
        if (googleRoutes[defaultMode]) {
            selectRouteMode(defaultMode, googleRoutes, data);
        } else {
            // Fallback: Just update the summary with the main response data
            updateRouteSummaryFallback(data);
        }
    }
    
    function updateRouteSummaryFallback(data) {
        // Use the main response data when Google routes aren't available
        const timeBig = document.getElementById('routeTimeBig');
        const distMeta = document.getElementById('routeDistanceMeta');
        const viaMeta = document.getElementById('routeViaMeta');
        const fareRegular = document.getElementById('fareRegular');
        const fareStudent = document.getElementById('fareStudent');
        const stepsContainer = document.getElementById('routeStepsList');
        const fareDisplay = document.querySelector('.fare-display');
        
        // Format time nicely
        const minutes = Math.round(data.travel_time_minutes || 0);
        if (minutes >= 60) {
            const hours = Math.floor(minutes / 60);
            const mins = minutes % 60;
            timeBig.textContent = `${hours} hr ${mins} min`;
        } else {
            timeBig.textContent = `${minutes} min`;
        }
        
        distMeta.textContent = `${(data.distance_km || 0).toFixed(1)} km`;
        viaMeta.textContent = 'via Transit';
        
        // Smart fare display: Use jeepney alternatives if available, otherwise show appropriate message
        const alternatives = data.alternatives || [];
        const hasJeepneyRoutes = alternatives.length > 0 && alternatives[0].source === 'local_data';
        
        if (hasJeepneyRoutes) {
            // Use first jeepney route's fare for main display
            const firstRoute = alternatives[0];
            fareRegular.textContent = firstRoute.regular_fare || '₱13.00';
            fareStudent.textContent = firstRoute.student_fare || '₱10.40';
            viaMeta.textContent = `via ${firstRoute.code || firstRoute.code_1 || 'Jeepney'}`;
            
            if (fareDisplay) fareDisplay.style.display = 'flex';
        } else if (data.regular_fare > 0) {
            // Use calculated fare if available
            fareRegular.textContent = `₱${(data.regular_fare || 0).toFixed(2)}`;
            fareStudent.textContent = `₱${(data.student_fare || 0).toFixed(2)}`;
            if (fareDisplay) fareDisplay.style.display = 'flex';
        } else {
            // No fare info - hide or show N/A
            fareRegular.textContent = 'N/A';
            fareStudent.textContent = 'N/A';
            if (fareDisplay) fareDisplay.style.display = 'none';
        }
        
        // Build step instructions
        let stepsHtml = '';
        
        if (hasJeepneyRoutes) {
            const firstRoute = alternatives[0];
            stepsHtml = `
                <div class="route-step">
                    <div class="step-icon walking">
                        <i class="fa-solid fa-person-walking"></i>
                    </div>
                    <div class="step-content">
                        <div class="step-instruction">${firstRoute.walk_to_stop || 'Walk to jeepney stop'}</div>
                        <div class="step-meta">${firstRoute.walk_dist || ''}</div>
                    </div>
                </div>
                <div class="route-step">
                    <div class="step-icon transit">
                        <i class="fa-solid fa-bus"></i>
                    </div>
                    <div class="step-content">
                        <div class="step-instruction">Take ${firstRoute.code || firstRoute.code_1} jeepney</div>
                        <div class="step-meta">Board at ${firstRoute.board_at || 'stop'} → Alight at ${firstRoute.alight_at || 'destination'}</div>
                    </div>
                </div>
                <div class="route-step">
                    <div class="step-icon walking">
                        <i class="fa-solid fa-flag-checkered"></i>
                    </div>
                    <div class="step-content">
                        <div class="step-instruction">Arrive at destination</div>
                        <div class="step-meta">Fare: ${firstRoute.regular_fare || '₱13.00'} (Regular) / ${firstRoute.student_fare || '₱10.40'} (Student)</div>
                    </div>
                </div>`;
        } else {
            stepsHtml = `
                <div class="route-step">
                    <div class="step-icon transit">
                        <i class="fa-solid fa-location-dot"></i>
                    </div>
                    <div class="step-content">
                        <div class="step-instruction">Route calculated</div>
                        <div class="step-meta">${(data.distance_km || 0).toFixed(1)} km • ${minutes} min</div>
                    </div>
                </div>
                <div class="route-step">
                    <div class="step-icon walking">
                        <i class="fa-solid fa-flag-checkered"></i>
                    </div>
                    <div class="step-content">
                        <div class="step-instruction">Arrive at destination</div>
                        <div class="step-meta">See Recommended Jeepney Routes below for fare info</div>
                    </div>
                </div>`;
        }
        
        stepsContainer.innerHTML = stepsHtml;
        
        // Show alternatives if available
        const altContainer = document.getElementById('alternativeRoutesContainer');
        if (data.alternatives && data.alternatives.length > 0) {
            altContainer.style.display = 'block';
            renderAlternativeRoutes(data.alternatives);
        } else {
            altContainer.style.display = 'none';
        }
    }
    
    function setupRouteModeTabs(googleRoutes, routeResponse) {
        const tabs = document.querySelectorAll('.route-tab');
        
        tabs.forEach(tab => {
            const mode = tab.dataset.mode;
            const routeData = googleRoutes[mode];
            
            // Enable/disable based on availability
            const hasData = !!routeData;
            tab.disabled = !hasData;
            tab.style.opacity = hasData ? '1' : '0.4';
            
            tab.onclick = () => {
                if (hasData) {
                    selectRouteMode(mode, googleRoutes, routeResponse);
                } else {
                    alertMsg(`${mode.charAt(0).toUpperCase() + mode.slice(1)} route not available for this location`);
                }
            };
        });
    }
    
    function selectRouteMode(mode, googleRoutes, routeResponse) {
        const routeData = googleRoutes[mode];
        if (!routeData) {
            // Fallback to main data
            updateRouteSummaryFallback(routeResponse);
            return;
        }
        
        // Update tab active state
        document.querySelectorAll('.route-tab').forEach(tab => {
            tab.classList.toggle('active', tab.dataset.mode === mode);
        });
        
        // Draw route on map
        if (routeData.path_coords && routeData.path_coords.length > 0) {
            drawGoogleRouteOnMap(routeData.path_coords, mode);
        }
        
        // Update summary card
        updateRouteSummary(routeData, mode, routeResponse);
        
        // Update directions
        updateRouteDirections(routeData, mode);
        
        // Show alternatives for transit
        const altContainer = document.getElementById('alternativeRoutesContainer');
        if (mode === 'transit' && routeResponse.alternatives && routeResponse.alternatives.length > 0) {
            altContainer.style.display = 'block';
            renderAlternativeRoutes(routeResponse.alternatives);
        } else {
            altContainer.style.display = 'none';
        }
    }
    
    function updateRouteSummary(routeData, mode, fullResponse) {
        const timeBig = document.getElementById('routeTimeBig');
        const distMeta = document.getElementById('routeDistanceMeta');
        const viaMeta = document.getElementById('routeViaMeta');
        const fareRegular = document.getElementById('fareRegular');
        const fareStudent = document.getElementById('fareStudent');
        const fareDisplay = document.querySelector('.fare-display');
        
        // Format duration - prefer duration_text, fallback to minutes calculation
        if (routeData.duration_text) {
            timeBig.textContent = routeData.duration_text;
        } else {
            const mins = Math.round(routeData.duration_minutes || fullResponse.travel_time_minutes || 0);
            if (mins >= 60) {
                const hrs = Math.floor(mins / 60);
                const remMins = mins % 60;
                timeBig.textContent = `${hrs} hr ${remMins} min`;
            } else {
                timeBig.textContent = `${mins} min`;
            }
        }
        
        // Format distance
        distMeta.textContent = routeData.distance_text || `${(routeData.distance_km || fullResponse.distance_km || 0).toFixed(1)} km`;
        
        const modeLabels = { transit: 'via Transit', driving: 'by Car', walking: 'on Foot' };
        viaMeta.textContent = modeLabels[mode] || 'via Transit';
        
        // Smart fare display based on mode and available data
        const alternatives = fullResponse?.alternatives || [];
        const hasJeepneyRoutes = alternatives.length > 0 && alternatives[0].source === 'local_data';
        
        if (mode === 'transit' && hasJeepneyRoutes) {
            // Use jeepney fare for transit mode
            const firstRoute = alternatives[0];
            fareRegular.textContent = firstRoute.regular_fare || '₱13.00';
            fareStudent.textContent = firstRoute.student_fare || '₱10.40';
            viaMeta.textContent = `via ${firstRoute.code || firstRoute.code_1 || 'Jeepney'}`;
            if (fareDisplay) fareDisplay.style.display = 'flex';
        } else if (mode === 'walking') {
            // Walking is free
            fareRegular.textContent = 'Free';
            fareStudent.textContent = 'Free';
            if (fareDisplay) fareDisplay.style.display = 'flex';
        } else if (mode === 'driving') {
            // Driving doesn't have fare
            fareRegular.textContent = 'N/A';
            fareStudent.textContent = 'N/A';
            if (fareDisplay) fareDisplay.style.display = 'none';
        } else if (fullResponse && fullResponse.regular_fare > 0) {
            fareRegular.textContent = `₱${(fullResponse.regular_fare || 0).toFixed(2)}`;
            fareStudent.textContent = `₱${(fullResponse.student_fare || 0).toFixed(2)}`;
            if (fareDisplay) fareDisplay.style.display = 'flex';
        } else {
            fareRegular.textContent = 'N/A';
            fareStudent.textContent = 'N/A';
            if (fareDisplay) fareDisplay.style.display = 'none';
        }
    }
    
    function updateRouteDirections(routeData, mode) {
        const stepsContainer = document.getElementById('routeStepsList');
        const steps = routeData.steps || [];
        
        if (steps.length === 0) {
            stepsContainer.innerHTML = `
                <div class="no-routes-msg">
                    <i class="fa-solid fa-directions"></i>
                    <p>No step-by-step directions available</p>
                </div>`;
            return;
        }
        
        let html = '';
        steps.forEach((step, idx) => {
            const isTransit = step.travel_mode === 'TRANSIT';
            const isWalking = step.travel_mode === 'WALKING';
            const iconClass = isWalking ? 'walking' : (isTransit ? 'transit' : 'driving');
            const icon = isWalking ? 'fa-person-walking' : (isTransit ? 'fa-bus' : 'fa-car');
            
            // Clean instruction HTML
            const instruction = (step.instruction || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
            
            html += `
                <div class="route-step">
                    <div class="step-icon ${iconClass}">
                        <i class="fa-solid ${icon}"></i>
                    </div>
                    <div class="step-content">
                        <div class="step-instruction">${instruction || `Step ${idx + 1}`}</div>
                        <div class="step-meta">${step.distance || ''} ${step.duration ? '• ' + step.duration : ''}</div>
                        ${isTransit && step.transit ? `
                            <div class="step-transit-info">
                                <span class="transit-line">
                                    <i class="fa-solid fa-bus"></i>
                                    ${step.transit.line_name || 'Transit'}
                                </span>
                                <div class="transit-stops">
                                    ${step.transit.departure_stop || ''} → ${step.transit.arrival_stop || ''}
                                    ${step.transit.num_stops ? ` (${step.transit.num_stops} stops)` : ''}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                </div>`;
        });
        
        stepsContainer.innerHTML = html;
    }
    
    function renderAlternativeRoutes(alternatives) {
        const list = document.getElementById('alternativeRoutesList');
        list.innerHTML = '';
        
        if (!alternatives || alternatives.length === 0) {
            list.innerHTML = `
                <li class="no-routes-message">
                    <i class="fa-solid fa-route"></i>
                    <span>No jeepney routes found for this path. Try different locations within Cebu City.</span>
                </li>
            `;
            return;
        }
        
        alternatives.forEach((alt, idx) => {
            const li = document.createElement('li');
            li.className = 'alt-route-item';
            li.dataset.index = idx;
            
            // Check if this is from local Cebu jeepney data
            const isLocalData = alt.source === 'local_data';
            
            // Build route codes display - MORE PROMINENT for local jeepney codes
            let codesHtml = '';
            if (alt.type === 'direct') {
                const codeText = alt.code || 'Transit';
                codesHtml = `
                    <span class="jeepney-code-badge ${isLocalData ? 'cebu-jeepney' : ''}">
                        <i class="fa-solid fa-bus"></i> 
                        <strong>${codeText}</strong>
                    </span>
                `;
            } else if (alt.type === 'transfer') {
                const codes = alt.all_codes || [alt.code_1, alt.code_2];
                codesHtml = codes.map((code, i) => 
                    `<span class="jeepney-code-badge ${isLocalData ? 'cebu-jeepney' : ''} ${i > 0 ? 'transfer' : ''}">
                        <i class="fa-solid fa-bus"></i> 
                        <strong>${code}</strong>
                    </span>`
                ).join('<i class="fa-solid fa-arrow-right transfer-arrow"></i>');
            }
            
            // Build description
            let descriptionHtml = '';
            if (alt.description) {
                descriptionHtml = `<div class="route-description">${alt.description}</div>`;
            }
            
            // Build detailed instructions
            let instructionsHtml = '';
            if (alt.instructions && alt.instructions.length > 0) {
                instructionsHtml = `
                    <div class="route-instructions">
                        <div class="instructions-title">
                            <i class="fa-solid fa-list-check"></i> Step-by-step:
                        </div>
                        <ol class="instructions-list">
                            ${alt.instructions.map(instr => `<li>${instr}</li>`).join('')}
                        </ol>
                    </div>
                `;
            }
            
            // Walk distance info
            const walkInfo = alt.walk_to_stop || (alt.walk_dist ? `🚶 Walk ${alt.walk_dist} to stop` : '');
            const walkDestInfo = alt.walk_from_stop || (alt.walk_dist_dest ? ` → 🚶 ${alt.walk_dist_dest} to destination` : '');
            
            li.innerHTML = `
                <div class="alt-route-header">
                    <div class="route-type-indicator ${alt.type === 'direct' ? 'direct' : 'transfer'}">
                        ${alt.type === 'direct' ? '🚌 Direct Route' : '🔄 1 Transfer Required'}
                    </div>
                    ${alt.duration ? `<span class="alt-route-time">${alt.duration}</span>` : ''}
                </div>
                <div class="alt-route-codes-container">${codesHtml}</div>
                ${descriptionHtml}
                <div class="alt-route-stops">
                    <div class="stop-info origin">
                        <span class="stop-icon">📍</span>
                        <span class="stop-label">Board at:</span> 
                        <span class="stop-name">${alt.board_at || 'Start'}</span>
                    </div>
                    ${alt.transfer_at ? `
                        <div class="stop-info transfer">
                            <span class="stop-icon">🔄</span>
                            <span class="stop-label">Transfer at:</span> 
                            <span class="stop-name">${alt.transfer_at}</span>
                        </div>
                    ` : ''}
                    <div class="stop-info destination">
                        <span class="stop-icon">🏁</span>
                        <span class="stop-label">Alight at:</span> 
                        <span class="stop-name">${alt.alight_at || 'End'}</span>
                    </div>
                </div>
                ${walkInfo ? `<div class="walk-info"><i class="fa-solid fa-person-walking"></i> ${walkInfo}</div>` : ''}
                ${instructionsHtml}
                <div class="alt-route-fares">
                    <div class="fare-item regular">
                        <span class="fare-label">💵 Regular</span>
                        <span class="fare-amount">${alt.regular_fare || '₱13.00'}</span>
                    </div>
                    <div class="fare-item student">
                        <span class="fare-label">🎓 Student</span>
                        <span class="fare-amount">${alt.student_fare || '₱10.40'}</span>
                    </div>
                </div>
                ${alt.num_stops ? `<div class="stops-count">📍 ${alt.num_stops} stops along the way</div>` : ''}
                <button type="button" class="view-path-btn" data-alt-index="${idx}">
                    <i class="fa-solid fa-map"></i> View Route on Map
                </button>
            `;
            
            // Click handler for view button
            const viewBtn = li.querySelector('.view-path-btn');
            viewBtn.onclick = (e) => {
                e.stopPropagation();
                toggleAlternativeRoute(alt, viewBtn, idx);
            };
            
            list.appendChild(li);
        });
    }
    
    let currentAltRouteLayer = null;
    let currentAltBtn = null;
    let currentAltMarkersLeaflet = [];
    
    function toggleAlternativeRoute(alt, btn, idx) {
        // Check if Mapbox is available
        if (isMapboxReady()) {
            toggleAlternativeRouteMapbox(alt, btn, idx);
            return;
        }
        
        // Check if Google Maps is available
        if (window.googleMap) {
            toggleAlternativeRouteGoogleMaps(alt, btn, idx);
            return;
        }
        
        // Fallback to Leaflet
        if (!getMapObjects()) return;
        
        // Toggle off if same route
        if (currentAltBtn === btn && btn.classList.contains('viewing')) {
            if (currentAltRouteLayer) {
                foliumMap.removeLayer(currentAltRouteLayer);
                currentAltRouteLayer = null;
            }
            // Clear markers
            currentAltMarkersLeaflet.forEach(m => foliumMap.removeLayer(m));
            currentAltMarkersLeaflet = [];
            
            btn.innerHTML = '<i class="fa-solid fa-eye"></i> View on Map';
            btn.classList.remove('viewing');
            currentAltBtn = null;
            
            // Restore main route
            if (window.currentGoogleRoutes?.transit?.path_coords) {
                drawGoogleRouteOnMap(window.currentGoogleRoutes.transit.path_coords, 'transit');
            }
            return;
        }
        
        // Reset previous button
        if (currentAltBtn) {
            currentAltBtn.innerHTML = '<i class="fa-solid fa-eye"></i> View on Map';
            currentAltBtn.classList.remove('viewing');
        }
        
        // Clear existing layers
        if (currentAltRouteLayer) {
            foliumMap.removeLayer(currentAltRouteLayer);
            currentAltRouteLayer = null;
        }
        currentAltMarkersLeaflet.forEach(m => foliumMap.removeLayer(m));
        currentAltMarkersLeaflet = [];
        if (window.activeRouteLayers?.['googleRoute']) {
            foliumMap.removeLayer(window.activeRouteLayers['googleRoute']);
        }
        
        // Try to build path from available coordinates
        let pathCoords = [];
        
        // If we have path_coords directly, use them
        if (alt.path_coords && alt.path_coords.length > 0) {
            pathCoords = alt.path_coords;
        } 
        // For local jeepney data, build path from board/transfer/alight coordinates
        else if (alt.source === 'local_data') {
            if (alt.board_coords) {
                pathCoords.push(alt.board_coords);
            }
            if (alt.transfer_coords) {
                pathCoords.push(alt.transfer_coords);
            }
            if (alt.alight_coords) {
                pathCoords.push(alt.alight_coords);
            }
        }
        
        // Draw the route if we have coordinates
        if (pathCoords.length >= 2) {
            // For transfer routes, draw two different colored legs
            if (alt.type === 'transfer' && alt.transfer_coords && pathCoords.length === 3) {
                // Leg 1: Board to Transfer (green)
                const leg1 = L_Leaflet.polyline([pathCoords[0], pathCoords[1]], {
                    color: '#16a34a',
                    weight: 6,
                    opacity: 0.9
                });
                leg1.addTo(foliumMap);
                
                // Leg 2: Transfer to Alight (blue)
                const leg2 = L_Leaflet.polyline([pathCoords[1], pathCoords[2]], {
                    color: '#2563eb',
                    weight: 6,
                    opacity: 0.9
                });
                leg2.addTo(foliumMap);
                
                // Store as a layer group for removal
                currentAltRouteLayer = L_Leaflet.layerGroup([leg1, leg2]);
                currentAltRouteLayer.addTo(foliumMap);
            } else {
                // Direct route - single green line
                const polyline = L_Leaflet.polyline(pathCoords, {
                    color: '#16a34a',
                    weight: 6,
                    opacity: 0.9
                });
                polyline.addTo(foliumMap);
                currentAltRouteLayer = polyline;
            }
            
            // Add markers for stops
            const createStopIcon = (color, label) => L_Leaflet.divIcon({
                className: 'custom-stop-marker',
                html: `<div style="
                    background: ${color}; 
                    color: white; 
                    width: 28px; 
                    height: 28px; 
                    border-radius: 50%; 
                    display: flex; 
                    align-items: center; 
                    justify-content: center;
                    font-weight: bold;
                    font-size: 12px;
                    border: 3px solid white;
                    box-shadow: 0 2px 6px rgba(0,0,0,0.3);
                ">${label}</div>`,
                iconSize: [28, 28],
                iconAnchor: [14, 14]
            });
            
            // Board marker
            if (alt.board_coords) {
                const boardMarker = L_Leaflet.marker(alt.board_coords, {
                    icon: createStopIcon('#16a34a', 'B')
                }).bindPopup(`<b>Board here</b><br>${alt.board_at || 'Start'}<br><small>Ride: ${alt.code || alt.code_1 || ''}</small>`);
                boardMarker.addTo(foliumMap);
                currentAltMarkersLeaflet.push(boardMarker);
            }
            
            // Transfer marker
            if (alt.transfer_coords && alt.transfer_at) {
                const transferMarker = L_Leaflet.marker(alt.transfer_coords, {
                    icon: createStopIcon('#f59e0b', 'T')
                }).bindPopup(`<b>Transfer here</b><br>${alt.transfer_at}<br><small>Switch to: ${alt.code_2 || ''}</small>`);
                transferMarker.addTo(foliumMap);
                currentAltMarkersLeaflet.push(transferMarker);
            }
            
            // Alight marker
            if (alt.alight_coords) {
                const alightMarker = L_Leaflet.marker(alt.alight_coords, {
                    icon: createStopIcon('#dc2626', 'A')
                }).bindPopup(`<b>Alight here</b><br>${alt.alight_at || 'Destination'}`);
                alightMarker.addTo(foliumMap);
                currentAltMarkersLeaflet.push(alightMarker);
            }
            
            // Fit bounds to show all markers
            const bounds = L_Leaflet.latLngBounds(pathCoords);
            foliumMap.fitBounds(bounds.pad(0.2));
            
            btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Hide';
            btn.classList.add('viewing');
            currentAltBtn = btn;
        } else {
            alertMsg('Path data not available for this route');
        }
    }
    
    // Mapbox version of toggleAlternativeRoute
    function toggleAlternativeRouteMapbox(alt, btn, idx) {
        // Toggle off if same route
        if (currentAltBtn === btn && btn.classList.contains('viewing')) {
            clearMapboxRoute();
            btn.innerHTML = '<i class="fa-solid fa-eye"></i> View on Map';
            btn.classList.remove('viewing');
            currentAltBtn = null;
            return;
        }
        
        // Reset previous button
        if (currentAltBtn) {
            currentAltBtn.innerHTML = '<i class="fa-solid fa-eye"></i> View on Map';
            currentAltBtn.classList.remove('viewing');
        }
        
        // Clear existing route
        clearMapboxRoute();
        
        // Build path coordinates
        let pathCoords = [];
        if (alt.path_coords && alt.path_coords.length > 0) {
            pathCoords = alt.path_coords;
        } else if (alt.source === 'local_data') {
            if (alt.board_coords) pathCoords.push(alt.board_coords);
            if (alt.transfer_coords) pathCoords.push(alt.transfer_coords);
            if (alt.alight_coords) pathCoords.push(alt.alight_coords);
        }
        
        if (pathCoords.length >= 2) {
            // Draw the route
            const color = alt.type === 'transfer' ? '#2563eb' : '#16a34a';
            drawMapboxRoute(pathCoords, color);
            
            // Add markers for stops
            if (alt.board_coords) {
                const el = document.createElement('div');
                el.className = 'mapbox-marker origin';
                el.innerHTML = 'B';
                const marker = new mapboxgl.Marker(el)
                    .setLngLat([alt.board_coords[1], alt.board_coords[0]])
                    .setPopup(new mapboxgl.Popup().setHTML(`<b>Board here</b><br>${alt.board_at || 'Start'}<br><small>Ride: ${alt.code || alt.code_1 || ''}</small>`))
                    .addTo(mapboxMap);
                mapboxAltMarkers.push(marker);
            }
            
            if (alt.transfer_coords && alt.transfer_at) {
                const el = document.createElement('div');
                el.className = 'mapbox-marker transfer';
                el.innerHTML = 'T';
                const marker = new mapboxgl.Marker(el)
                    .setLngLat([alt.transfer_coords[1], alt.transfer_coords[0]])
                    .setPopup(new mapboxgl.Popup().setHTML(`<b>Transfer here</b><br>${alt.transfer_at}<br><small>Switch to: ${alt.code_2 || ''}</small>`))
                    .addTo(mapboxMap);
                mapboxAltMarkers.push(marker);
            }
            
            if (alt.alight_coords) {
                const el = document.createElement('div');
                el.className = 'mapbox-marker destination';
                el.innerHTML = 'A';
                const marker = new mapboxgl.Marker(el)
                    .setLngLat([alt.alight_coords[1], alt.alight_coords[0]])
                    .setPopup(new mapboxgl.Popup().setHTML(`<b>Alight here</b><br>${alt.alight_at || 'Destination'}`))
                    .addTo(mapboxMap);
                mapboxAltMarkers.push(marker);
            }
            
            btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Hide';
            btn.classList.add('viewing');
            currentAltBtn = btn;
        } else {
            alertMsg('Path data not available for this route');
        }
    }
    
    // Google Maps version of toggleAlternativeRoute
    function toggleAlternativeRouteGoogleMaps(alt, btn, idx) {
        // Toggle off if same route
        if (currentAltBtn === btn && btn.classList.contains('viewing')) {
            clearGoogleMapRoute();
            btn.innerHTML = '<i class="fa-solid fa-eye"></i> View on Map';
            btn.classList.remove('viewing');
            currentAltBtn = null;
            return;
        }
        
        // Reset previous button
        if (currentAltBtn) {
            currentAltBtn.innerHTML = '<i class="fa-solid fa-eye"></i> View on Map';
            currentAltBtn.classList.remove('viewing');
        }
        
        // Clear existing route
        clearGoogleMapRoute();
        
        // Draw the jeepney route
        if (alt.source === 'local_data' && (alt.board_coords || alt.path_coords)) {
            drawJeepneyRouteOnGoogleMap(alt);
            btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Hide';
            btn.classList.add('viewing');
            currentAltBtn = btn;
        } else if (alt.path_coords && alt.path_coords.length >= 2) {
            // Draw path from path_coords
            const pathLatLngs = alt.path_coords.map(coord => ({ lat: coord[0], lng: coord[1] }));
            const polyline = new google.maps.Polyline({
                path: pathLatLngs,
                geodesic: true,
                strokeColor: '#ea4335',
                strokeOpacity: 0.9,
                strokeWeight: 6
            });
            polyline.setMap(window.googleMap);
            window.currentRoutePolylines = window.currentRoutePolylines || [];
            window.currentRoutePolylines.push(polyline);
            
            // Fit bounds
            const bounds = new google.maps.LatLngBounds();
            pathLatLngs.forEach(coord => bounds.extend(coord));
            window.googleMap.fitBounds(bounds, { padding: 50 });
            
            btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Hide';
            btn.classList.add('viewing');
            currentAltBtn = btn;
        } else {
            alertMsg('Path data not available for this route');
        }
    }
    
    function drawGoogleRouteOnMap(pathCoords, mode) {
        if (!getMapObjects() || !pathCoords || pathCoords.length === 0) return;
        
        // Clear existing route layer
        if (window.activeRouteLayers?.['googleRoute']) {
            foliumMap.removeLayer(window.activeRouteLayers['googleRoute']);
        }
        if (currentAltRouteLayer) {
            foliumMap.removeLayer(currentAltRouteLayer);
            currentAltRouteLayer = null;
        }
        
        const colors = { transit: '#1a73e8', driving: '#4285f4', walking: '#34a853' };
        const color = colors[mode] || '#1a73e8';
        
        const polyline = L_Leaflet.polyline(pathCoords, {
            color: color,
            weight: 6,
            opacity: 0.85,
            dashArray: mode === 'walking' ? '10, 10' : null
        });
        
        polyline.addTo(foliumMap);
        foliumMap.fitBounds(polyline.getBounds().pad(0.1));
        
        window.activeRouteLayers = window.activeRouteLayers || {};
        window.activeRouteLayers['googleRoute'] = polyline;
    }

    function clearCurrentRoute() {
        if (currentRouteLayer) {
            foliumMap.removeLayer(currentRouteLayer);
            currentRouteLayer = null;
        }
        if (currentActiveButton) {
            const isSaved = currentActiveButton.classList.contains('view-saved-route');
            const originalText = isSaved ? 'View' : 'View Route';
            currentActiveButton.innerHTML = `<i class="fa-solid fa-map"></i> ${originalText}`;
            currentActiveButton.classList.remove('viewing');
            currentActiveButton = null;
        }
        // Clear Google route layer
        if (window.activeRouteLayers && window.activeRouteLayers['googleRoute']) {
            foliumMap.removeLayer(window.activeRouteLayers['googleRoute']);
            delete window.activeRouteLayers['googleRoute'];
        }
        // Clear alternative route layer
        if (currentAltRouteLayer) {
            foliumMap.removeLayer(currentAltRouteLayer);
            currentAltRouteLayer = null;
        }
    }

    // === TOGGLE GOOGLE TRANSIT ROUTE ON MAP ===
    function toggleGoogleTransitRoute(routeData, btn) {
        if (!getMapObjects()) return;
        
        // Toggle off if same button is clicked
        if (currentViewedBtn === btn && btn.classList.contains('is-viewing')) {
            if (window.activeRouteLayers['googleTransitRoute']) {
                foliumMap.removeLayer(window.activeRouteLayers['googleTransitRoute']);
                delete window.activeRouteLayers['googleTransitRoute'];
            }
            btn.innerHTML = '<i class="fa-solid fa-eye"></i> View Path';
            btn.style.backgroundColor = '#1a73e8';
            btn.classList.remove('is-viewing');
            currentViewedBtn = null;
            return;
        }
        
        // Clear previous viewed route
        if (currentViewedBtn) {
            currentViewedBtn.innerHTML = '<i class="fa-solid fa-eye"></i> View Path';
            currentViewedBtn.style.backgroundColor = currentViewedBtn.dataset.originalColor || '#2196F3';
            currentViewedBtn.classList.remove('is-viewing');
        }
        
        // Clear any existing layers
        if (window.activeRouteLayers['googleTransitRoute']) {
            foliumMap.removeLayer(window.activeRouteLayers['googleTransitRoute']);
        }
        if (window.activeRouteLayers['suggestedJeepVisual']) {
            foliumMap.removeLayer(window.activeRouteLayers['suggestedJeepVisual']);
            delete window.activeRouteLayers['suggestedJeepVisual'];
        }
        
        // Draw the route
        if (routeData.path_coords && routeData.path_coords.length > 0) {
            try {
                const layerGroup = L_Leaflet.featureGroup();
                
                // Main route line
                const polyline = L_Leaflet.polyline(routeData.path_coords, {
                    color: '#1a73e8',
                    weight: 6,
                    opacity: 0.9
                });
                layerGroup.addLayer(polyline);
                
                // Add markers at start and end
                const startCoord = routeData.path_coords[0];
                const endCoord = routeData.path_coords[routeData.path_coords.length - 1];
                
                const startIcon = L_Leaflet.AwesomeMarkers.icon({
                    icon: 'circle',
                    prefix: 'fa',
                    markerColor: 'blue'
                });
                const endIcon = L_Leaflet.AwesomeMarkers.icon({
                    icon: 'flag-checkered',
                    prefix: 'fa',
                    markerColor: 'red'
                });
                
                layerGroup.addLayer(L_Leaflet.marker(startCoord, {icon: startIcon}).bindPopup('Start'));
                layerGroup.addLayer(L_Leaflet.marker(endCoord, {icon: endIcon}).bindPopup('Destination'));
                
                layerGroup.addTo(foliumMap);
                foliumMap.fitBounds(layerGroup.getBounds().pad(0.1));
                window.activeRouteLayers['googleTransitRoute'] = layerGroup;
                
                // Update button state
                btn.dataset.originalColor = '#1a73e8';
                btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Hide Path';
                btn.style.backgroundColor = '#e65100';
                btn.classList.add('is-viewing');
                currentViewedBtn = btn;
                
            } catch (err) {
                console.error('Error drawing Google Transit route:', err);
                alertMsg('Error displaying route on map');
            }
        } else {
            alertMsg('No path data available for this route');
        }
    }

    // === GOOGLE MAPS ROUTE HANDLING ===
    window.activeRouteLayers = window.activeRouteLayers || {};
    let activeGoogleMode = null;

    function setupGoogleRouteButtons(googleRoutes) {
        const btnWalking = document.getElementById('btnWalkingRoute');
        const btnDriving = document.getElementById('btnDrivingRoute');
        const btnTransit = document.getElementById('btnTransitRoute');
        
        // Reset all buttons
        [btnWalking, btnDriving, btnTransit].forEach(btn => {
            if (btn) btn.classList.remove('active-mode');
        });
        activeGoogleMode = null;

        // Walking route handler
        if (btnWalking) {
            btnWalking.onclick = () => {
                if (googleRoutes.walking) {
                    toggleGoogleRoute('walking', googleRoutes.walking, btnWalking, '#4caf50');
                } else {
                    alertMsg('Walking route not available');
                }
            };
            btnWalking.disabled = !googleRoutes.walking;
            btnWalking.style.opacity = googleRoutes.walking ? '1' : '0.5';
        }

        // Driving route handler
        if (btnDriving) {
            btnDriving.onclick = () => {
                if (googleRoutes.driving) {
                    toggleGoogleRoute('driving', googleRoutes.driving, btnDriving, '#2196f3');
                } else {
                    alertMsg('Driving route not available');
                }
            };
            btnDriving.disabled = !googleRoutes.driving;
            btnDriving.style.opacity = googleRoutes.driving ? '1' : '0.5';
        }

        // Transit route handler
        if (btnTransit) {
            btnTransit.onclick = () => {
                if (googleRoutes.transit) {
                    toggleGoogleRoute('transit', googleRoutes.transit, btnTransit, '#ff9800');
                } else {
                    alertMsg('Transit route not available for this location');
                }
            };
            btnTransit.disabled = !googleRoutes.transit;
            btnTransit.style.opacity = googleRoutes.transit ? '1' : '0.5';
        }
    }

    function toggleGoogleRoute(mode, routeData, btn, color) {
        if (!getMapObjects()) return;
        
        const routeDetailsEl = document.getElementById('googleRouteDetails');
        const durationEl = document.getElementById('googleRouteDuration');
        const distanceEl = document.getElementById('googleRouteDistance');
        const stepsEl = document.getElementById('googleRouteSteps');
        
        // If same mode is clicked, hide it
        if (activeGoogleMode === mode) {
            if (window.activeRouteLayers['googleRoute']) {
                foliumMap.removeLayer(window.activeRouteLayers['googleRoute']);
                delete window.activeRouteLayers['googleRoute'];
            }
            btn.classList.remove('active-mode');
            btn.style.boxShadow = 'none';
            routeDetailsEl.style.display = 'none';
            activeGoogleMode = null;
            return;
        }

        // Clear previous Google route
        if (window.activeRouteLayers['googleRoute']) {
            foliumMap.removeLayer(window.activeRouteLayers['googleRoute']);
        }
        
        // Reset all buttons
        document.querySelectorAll('.route-mode-btn').forEach(b => {
            b.classList.remove('active-mode');
            b.style.boxShadow = 'none';
        });

        // Draw new route
        if (routeData.path_coords && routeData.path_coords.length > 0) {
            const polyline = L_Leaflet.polyline(routeData.path_coords, {
                color: color,
                weight: 6,
                opacity: 0.8,
                dashArray: mode === 'walking' ? '10, 10' : null
            });
            
            polyline.addTo(foliumMap);
            window.activeRouteLayers['googleRoute'] = polyline;
            foliumMap.fitBounds(polyline.getBounds().pad(0.1));
        }

        // Update button state
        btn.classList.add('active-mode');
        btn.style.boxShadow = '0 0 0 3px ' + color + '55';
        activeGoogleMode = mode;

        // Show route details
        routeDetailsEl.style.display = 'block';
        durationEl.innerHTML = `<strong>⏱️ Duration:</strong> ${routeData.duration_text || '--'}`;
        distanceEl.innerHTML = `<strong>📏 Distance:</strong> ${routeData.distance_text || '--'}`;
        
        // Show steps/instructions
        if (routeData.steps && routeData.steps.length > 0) {
            let stepsHtml = '<div style="font-size: 11px; line-height: 1.4;">';
            routeData.steps.forEach((step, idx) => {
                let icon = '🚶';
                if (step.travel_mode === 'DRIVING') icon = '🚗';
                else if (step.travel_mode === 'TRANSIT') icon = '🚌';
                
                stepsHtml += `<div style="margin-bottom: 6px; padding: 4px; background: #f9f9f9; border-radius: 3px;">`;
                stepsHtml += `<span style="font-weight: 600;">${icon} Step ${idx + 1}:</span> `;
                
                // Clean HTML instructions
                const cleanInstruction = step.instruction.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
                stepsHtml += `${cleanInstruction}`;
                
                if (step.distance) stepsHtml += ` <span style="color: #666;">(${step.distance})</span>`;
                
                // For transit, show line info
                if (step.transit) {
                    stepsHtml += `<div style="margin-top: 2px; color: #1565c0;">`;
                    stepsHtml += `🚏 ${step.transit.line_name} - ${step.transit.departure_stop} → ${step.transit.arrival_stop}`;
                    if (step.transit.num_stops) stepsHtml += ` (${step.transit.num_stops} stops)`;
                    stepsHtml += `</div>`;
                }
                
                stepsHtml += `</div>`;
            });
            stepsHtml += '</div>';
            stepsEl.innerHTML = stepsHtml;
        } else {
            stepsEl.innerHTML = '<p style="color: #666;">No detailed steps available</p>';
        }
    }

    function drawNavigatedRoute(pathCoords, routeData) {
        console.log('drawNavigatedRoute called with:', { pathCoords, routeData });
        
        // Use Mapbox if available
        if (isMapboxReady()) {
            console.log('Using Mapbox to draw route');
            drawNavigatedRouteMapbox(pathCoords, routeData);
            return;
        }
        
        // Fallback to Leaflet
        console.log('Falling back to Leaflet');
        if (!getMapObjects()) return;
        clearCurrentRoute(); 

        try {
            const polyline = L_Leaflet.polyline(pathCoords, { color: '#2B86C3EE', weight: 8, opacity: 0.8 });
            
            const originIcon = L_Leaflet.AwesomeMarkers.icon({ icon: 'circle', prefix: 'fa', markerColor: 'blue' });
            const destIcon = L_Leaflet.AwesomeMarkers.icon({ icon: 'circle', prefix: 'fa', markerColor: 'red' });

            const originMarker = L_Leaflet.marker([routeData.origin_latitude, routeData.origin_longitude], {icon: originIcon}).bindPopup(routeData.origin_text || "Origin");
            const destMarker = L_Leaflet.marker([routeData.destination_latitude, routeData.destination_longitude], {icon: destIcon}).bindPopup(routeData.destination_text || "Destination");

            const layerGroup = L_Leaflet.featureGroup([polyline, originMarker, destMarker]);
            layerGroup.addTo(foliumMap);
            foliumMap.fitBounds(layerGroup.getBounds().pad(0.1));
            currentRouteLayer = layerGroup;
        } catch (err) {
            console.error(err);
            alertMsg('Error displaying route on map.');
        }
    }
    
    function drawNavigatedRouteMapbox(pathCoords, routeData) {
        console.log('drawNavigatedRouteMapbox called');
        console.log('mapboxMap:', mapboxMap);
        console.log('pathCoords:', pathCoords);
        console.log('routeData:', routeData);
        
        if (!mapboxMap) {
            console.error('Mapbox map not initialized!');
            return;
        }
        
        // Clear existing route and markers
        clearMapboxRoute();
        
        try {
            // If we have path coordinates, draw the route
            if (pathCoords && pathCoords.length >= 2) {
                drawMapboxRoute(pathCoords, '#2B86C3');
            } else {
                // If no path coords, get directions from Mapbox
                fetchMapboxDirections(routeData);
            }
            
            // Add origin marker
            if (mapboxOriginMarker) mapboxOriginMarker.remove();
            const originEl = document.createElement('div');
            originEl.className = 'mapbox-marker origin';
            originEl.innerHTML = 'A';
            mapboxOriginMarker = new mapboxgl.Marker(originEl)
                .setLngLat([parseFloat(routeData.origin_longitude), parseFloat(routeData.origin_latitude)])
                .setPopup(new mapboxgl.Popup().setHTML(`<b>📍 Origin</b><br>${routeData.origin_text || 'Start'}`))
                .addTo(mapboxMap);
            
            // Add destination marker
            if (mapboxDestMarker) mapboxDestMarker.remove();
            const destEl = document.createElement('div');
            destEl.className = 'mapbox-marker destination';
            destEl.innerHTML = 'B';
            mapboxDestMarker = new mapboxgl.Marker(destEl)
                .setLngLat([parseFloat(routeData.destination_longitude), parseFloat(routeData.destination_latitude)])
                .setPopup(new mapboxgl.Popup().setHTML(`<b>🏁 Destination</b><br>${routeData.destination_text || 'End'}`))
                .addTo(mapboxMap);
            
            // Fit bounds to show both markers
            const bounds = new mapboxgl.LngLatBounds()
                .extend([parseFloat(routeData.origin_longitude), parseFloat(routeData.origin_latitude)])
                .extend([parseFloat(routeData.destination_longitude), parseFloat(routeData.destination_latitude)]);
            mapboxMap.fitBounds(bounds, { padding: 80 });
            
        } catch (err) {
            console.error('Error drawing route on Mapbox:', err);
            alertMsg('Error displaying route on map.');
        }
    }
    
    function fetchMapboxDirections(routeData) {
        const origin = `${routeData.origin_longitude},${routeData.origin_latitude}`;
        const dest = `${routeData.destination_longitude},${routeData.destination_latitude}`;
        
        // Use transport_type from routeData or form, default to driving
        let transportType = routeData.transport_type || transportSelect?.value || 'driving';
        
        // Map transport types to Mapbox profiles
        const profileMap = {
            'driving': 'mapbox/driving',
            'walking': 'mapbox/walking',
            'cycling': 'mapbox/cycling',
            'driving-traffic': 'mapbox/driving-traffic'
        };
        
        const profile = profileMap[transportType] || 'mapbox/driving';
        
        fetch(`https://api.mapbox.com/directions/v5/${profile}/${origin};${dest}?geometries=geojson&access_token=${mapboxgl.accessToken}`)
            .then(r => r.json())
            .then(data => {
                if (data.routes && data.routes.length > 0) {
                    const route = data.routes[0];
                    const coords = route.geometry.coordinates;
                    
                    // Convert [lng, lat] to [lat, lng] for our drawMapboxRoute function
                    const pathCoords = coords.map(c => [c[1], c[0]]);
                    drawMapboxRoute(pathCoords, '#16a34a');
                }
            })
            .catch(err => {
                console.error('Mapbox Directions API error:', err);
            });
    }

    const saveSuggestionsContainer = $('#dynamicSuggestions');
    if (saveSuggestionsContainer) {
        saveSuggestionsContainer.addEventListener('click', (e) => {
            const saveButton = e.target.closest('.save-suggested-route');
            const viewButton = e.target.closest('.view-suggested-route');
            if (saveButton) {
                const routeId = saveButton.dataset.routeId;
                const formData = new FormData();
                formData.append('route_id', routeId);
                performSave('/routes/save_suggested_route/', formData);
            }
            if (viewButton) handleViewRouteClick(viewButton);
        });
    }

    const savedListContainer = $('#savedList');
    if (savedListContainer) {
        savedListContainer.addEventListener('click', (e) => {
            const deleteButton = e.target.closest('.delete-saved-route');
            const viewButton = e.target.closest('.view-saved-route');
            if (deleteButton) {
                const savedId = deleteButton.dataset.savedId;
                if (confirm('Delete this route?')) {
                    const formData = new FormData();
                    formData.append('saved_id', savedId);
                    const el = deleteButton.closest('.saved-route-item');
                    performDelete('/routes/delete_saved_route/', formData, el);
                }
            }
            if (viewButton) handleViewRouteClick(viewButton);
        });
    }

    // === JEEPNEY SUGGESTIONS TAB HANDLERS ===
    const jeepneySuggestionsListContainer = $('#jeepneySuggestionsList');
    if (jeepneySuggestionsListContainer) {
        jeepneySuggestionsListContainer.addEventListener('click', (e) => {
            const saveButton = e.target.closest('.save-suggested-route');
            const viewButton = e.target.closest('.view-suggested-route');
            
            if (saveButton) {
                const routeId = saveButton.dataset.routeId;
                const formData = new FormData();
                formData.append('route_id', routeId);
                performSave('/routes/save_suggested_route/', formData);
            }
            if (viewButton) handleViewRouteClick(viewButton);
        });
    }

    if (topNavSearch) {
        let searchDebounce;

        // 1. Handle Input (Auto-suggestions)
        topNavSearch.addEventListener('input', () => {
            const query = topNavSearch.value.trim();
            
            // Toggle clear button
            clearSearchBtn.style.display = query.length > 0 ? 'block' : 'none';

            clearTimeout(searchDebounce);
            if (query.length < 3) {
                topNavSuggestions.style.display = 'none';
                return;
            }

            searchDebounce = setTimeout(async () => {
                try {
                    // Limit search to Philippines/Cebu area for better relevance
                    const viewbox = '123.70,10.55,124.10,10.10'; 
                    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=5&viewbox=${viewbox}&bounded=0&countrycodes=ph`;
                    
                    const res = await fetch(url);
                    const results = await res.json();

                    topNavSuggestions.innerHTML = '';
                    
                    if (!results.length) {
                        topNavSuggestions.style.display = 'none';
                        return;
                    }

                    results.forEach(item => {
                        const div = document.createElement('div');
                        div.className = 'search-suggestion-item';
                        // Clean up the display name
                        const cleanName = item.display_name.split(',')[0]; 
                        
                        div.innerHTML = `<i class="fa-solid fa-location-dot"></i> <span>${item.display_name}</span>`;

                        div.addEventListener('click', () => {
                            // 2. On Selection: Pin to Map
                            topNavSearch.value = cleanName;
                            topNavSuggestions.style.display = 'none';
                            
                            if (getMapObjects()) {
                                mapIframe.contentWindow.postMessage({
                                    type: 'DRAW_PIN',
                                    mode: 'search', // Uses the new mode we added to views.py
                                    lat: parseFloat(item.lat),
                                    lng: parseFloat(item.lon),
                                    label: cleanName
                                }, '*');
                            } else {
                                alertMsg("Map is not ready yet.");
                            }
                        });
                        topNavSuggestions.appendChild(div);
                    });
                    
                    topNavSuggestions.style.display = 'block';

                } catch (error) {
                    console.error("Search error:", error);
                }
            }, 400);
        });

        // 3. Clear Button Logic
        clearSearchBtn.addEventListener('click', () => {
            topNavSearch.value = '';
            clearSearchBtn.style.display = 'none';
            topNavSuggestions.style.display = 'none';
            
            // Remove the pin from the map
            if (getMapObjects()) {
                mapIframe.contentWindow.postMessage({
                    type: 'CLEAR_PINS',
                    mode: 'search'
                }, '*');
            }
        });

        document.addEventListener('click', (e) => {
            if (!topNavSearch.contains(e.target) && !topNavSuggestions.contains(e.target)) {
                topNavSuggestions.style.display = 'none';
            }
        });
    }

    function handleViewRouteClick(button) {
        if (!getMapObjects()) return alertMsg('Map is not ready.');
        
        // Toggle OFF if clicking same button
        if (currentActiveButton === button) {
            clearCurrentRoute();
            return;
        }
        
        // Reset OLD button
        clearCurrentRoute();

        const ds = button.dataset;
        if (!ds.path || ds.path.length < 3) return alertMsg('Error: No path data.');

        try {
            const pathCoords = JSON.parse(ds.path);
            const polyline = L_Leaflet.polyline(pathCoords, { color: 'purple', weight: 4, opacity: 0.8 });
            
            let originMarker, destMarker;
            try {
                const oIcon = L_Leaflet.AwesomeMarkers.icon({ icon: 'circle', prefix: 'fa', markerColor: 'blue' });
                const dIcon = L_Leaflet.AwesomeMarkers.icon({ icon: 'circle', prefix: 'fa', markerColor: 'red' });
                originMarker = L_Leaflet.marker([ds.originLat, ds.originLon], {icon: oIcon}).bindPopup("Origin");
                destMarker = L_Leaflet.marker([ds.destLat, ds.destLon], {icon: dIcon}).bindPopup("Destination");
            } catch(e) {
                originMarker = L_Leaflet.marker([ds.originLat, ds.originLon]);
                destMarker = L_Leaflet.marker([ds.destLat, ds.destLon]);
            }

            const layerGroup = L_Leaflet.featureGroup([polyline, originMarker, destMarker]);
            layerGroup.addTo(foliumMap);
            foliumMap.fitBounds(layerGroup.getBounds().pad(0.1));

            currentRouteLayer = layerGroup;
            currentActiveButton = button;

            const unviewText = button.classList.contains('view-saved-route') ? 'Unview' : 'Unview Route';
            button.innerHTML = `<i class="fa-solid fa-eye-slash"></i> ${unviewText}`;
            button.classList.add('viewing');
            button.style.backgroundColor = '#f44336'; 
        } catch (err) {
            console.error(err);
            alertMsg('Error displaying route.');
        }
    }

    // === Toggle Suggestion Logic ===
    function toggleJeepneyRoute(jeep, btn) {
        const routeId = 'suggestedJeepVisual';
        
        if (btn.classList.contains('is-viewing')) {
            if (window.activeRouteLayers && window.activeRouteLayers[routeId]) {
                foliumMap.removeLayer(window.activeRouteLayers[routeId]);
                delete window.activeRouteLayers[routeId];
            }
            btn.innerHTML = '<i class="fa-solid fa-eye"></i> View Path';
            btn.style.backgroundColor = '#2196F3';
            btn.classList.remove('is-viewing');
            currentViewedBtn = null;
        } else {
            if (currentViewedBtn && currentViewedBtn !== btn) {
                currentViewedBtn.innerHTML = '<i class="fa-solid fa-eye"></i> View Path';
                currentViewedBtn.style.backgroundColor = '#2196F3';
                currentViewedBtn.classList.remove('is-viewing');
            }
            btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i> Unview';
            btn.style.backgroundColor = '#f44336';
            btn.classList.add('is-viewing');
            currentViewedBtn = btn;

            visualizeJeepneyOption(jeep);
        }
    }

    async function visualizeJeepneyOption(jeep) {
        if (!getMapObjects()) return;
        
        const routeId = 'suggestedJeepVisual';
        // Ensure global object exists
        if (!window.activeRouteLayers) window.activeRouteLayers = {};

        if (window.activeRouteLayers[routeId]) {
            foliumMap.removeLayer(window.activeRouteLayers[routeId]);
            delete window.activeRouteLayers[routeId];
        }
        
        document.body.style.cursor = 'wait';

        try {
            const layers = [];

            //Walk Line (Origin -> Board)
            const walkRes = await fetch('/routes/get_segment_path/', {
                method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrftoken},
                body: JSON.stringify({start: jeep.origin_coords, end: jeep.board_coords, mode: 'walking'})
            });
            const walkData = await walkRes.json();
            if(walkData.path_coords) layers.push(L_Leaflet.polyline(walkData.path_coords, {color: '#2196F3', weight: 5, dashArray: '10,10'}));
            
            //Walk Line (Alight -> Destination)
            const walkDestRes = await fetch('/routes/get_segment_path/', {
                method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrftoken},
                body: JSON.stringify({start: jeep.alight_coords, end: jeep.dest_coords, mode: 'walking'})
            });
            const walkDestData = await walkDestRes.json();
            if(walkDestData.path_coords) {
                layers.push(L_Leaflet.polyline(walkDestData.path_coords, {color: '#2196F3', weight: 5, dashArray: '10,10'}));
            }

            if (jeep.type === 'direct') {
                 const rideRes = await fetch('/routes/get_segment_path/', {
                    method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrftoken},
                    body: JSON.stringify({start: jeep.board_coords, end: jeep.alight_coords, mode: 'driving'})
                });
                const rideData = await rideRes.json();
                if(rideData.path_coords) layers.push(L_Leaflet.polyline(rideData.path_coords, {color: '#4CAF50', weight: 6}));
                
                layers.push(L_Leaflet.marker(jeep.board_coords).bindPopup(`<b>Board Here</b><br>${jeep.board_at}`));
                layers.push(L_Leaflet.marker(jeep.alight_coords).bindPopup(`<b>Get Off</b><br>${jeep.alight_at}`));

            } else if (jeep.type === 'transfer') {
                // Leg 1
                const r1 = await fetch('/routes/get_segment_path/', {
                    method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrftoken},
                    body: JSON.stringify({start: jeep.board_coords, end: jeep.transfer_coords, mode: 'driving'})
                });
                const d1 = await r1.json();
                if(d1.path_coords) layers.push(L_Leaflet.polyline(d1.path_coords, {color: '#2e7d32', weight: 6}));

                // Leg 2
                const r2 = await fetch('/routes/get_segment_path/', {
                    method: 'POST', headers: {'Content-Type': 'application/json', 'X-CSRFToken': csrftoken},
                    body: JSON.stringify({start: jeep.transfer_coords, end: jeep.alight_coords, mode: 'driving'})
                });
                const d2 = await r2.json();
                if(d2.path_coords) layers.push(L_Leaflet.polyline(d2.path_coords, {color: '#ff9800', weight: 6}));

                const transferIcon = L_Leaflet.divIcon({
                    className: 'custom-div-icon',
                    html: `<div style="background-color: #ff9800; width: 14px; height: 14px; border-radius: 50%; border: 2px solid white;"></div>`
                });

                layers.push(L_Leaflet.marker(jeep.board_coords).bindPopup(`<b>1. Ride ${jeep.code_1}</b>`));
                layers.push(L_Leaflet.marker(jeep.transfer_coords, {icon: transferIcon}).bindPopup(`<b>2. Transfer</b>`));
                layers.push(L_Leaflet.marker(jeep.alight_coords).bindPopup(`<b>3. Get Off</b>`));
            }

            const group = L_Leaflet.featureGroup(layers);
            group.addTo(foliumMap);
            foliumMap.fitBounds(group.getBounds().pad(0.2));
            window.activeRouteLayers[routeId] = group;

        } catch (err) {
            console.error(err);
        } finally {
            document.body.style.cursor = 'default';
        }
    }

    async function performSave(url, formData) {
        if (!csrftoken) return alertMsg('Error: CSRF token not found.');
        const res = await fetch(url, { method: 'POST', headers: { 'X-CSRFToken': csrftoken, 'X-Requested-With': 'XMLHttpRequest' }, body: formData });
        const data = await res.json();
        if (res.ok) { alertMsg(data.message); window.location.reload(); }
        else alertMsg('Error: ' + data.error);
    }

    async function performDelete(url, formData, el) {
        if (!csrftoken) return alertMsg('Error: CSRF token not found.');
        const res = await fetch(url, { method: 'POST', headers: { 'X-CSRFToken': csrftoken, 'X-Requested-With': 'XMLHttpRequest' }, body: formData });
        const data = await res.json();
        if (res.ok) { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }
        else alertMsg('Error: ' + data.error);
    }

    // === Fare Estimation ===
    function updateFare() {
        if (distInput && distInput.value && parseFloat(distInput.value) > 0) return; 
        const type = transportSelect?.value;
        if (!type) return;

        calculatedFareEl.textContent = '₱0.00';
        if (calculatedStudentFareEl) calculatedStudentFareEl.textContent = '₱0.00';
        calculatedTimeEl.textContent = '-- min';
        calculatedDistanceEl.textContent = '-- km';
        calculatedTransportEl.textContent = '--';
        fareInput.value = '0.00';
        distInput.value = '';
        timeInput.value = '';

        if (!originInput.value.trim() || !destinationInput.value.trim()) return;

        if (type === 'Jeepney') {
            if (codeInput) codeInput.value = 'UNKNOWN';
            fareInput.value = '13.00';
            // Use official Cebu fare: ₱13 regular, ₱10.50 student for first 4km
            calculatedFareEl.textContent = '₱13.00';
            if (calculatedStudentFareEl) calculatedStudentFareEl.textContent = '₱10.50';
            calculatedTransportEl.textContent = 'Jeepney';
            return;
        }
    }
    
    ['change', 'input'].forEach(evt => {
        transportSelect?.addEventListener(evt, updateFare);
    });

    // === Tutorial Logic ===
    const tutorialStepsData = [
      { title: "Welcome to TranCIT! 🚍", text: "TranCIT helps you navigate Cebu City. Let's show you around!", highlight: null },
      { title: "Plan Your Route", text: "Enter details in the left panel.", highlight: ".sidebar" },
      { title: "Interactive Map", text: "The map shows your route and stops.", highlight: ".map-area" },
      { title: "Helpful Suggestions", text: "See jeepney routes and suggestions on the right.", highlight: ".suggestions" },
      { title: "You're All Set!", text: "Click Help anytime to see this again.", highlight: null }
    ];

    let currentStep = 0;

    function showTutorialStep(step) {
        const data = tutorialStepsData[step];
        $$('.highlight-pulse').forEach(el => el.classList.remove('highlight-pulse'));
        
        tutorialTitle.textContent = data.title;
        tutorialText.textContent = data.text;
        tutorialIndicator.textContent = `Step ${step + 1} of ${tutorialStepsData.length}`;

        if (data.highlight) {
            const el = document.querySelector(data.highlight);
            if (el) el.classList.add('highlight-pulse');
        }

        nextTutorialBtn.textContent = (step === tutorialStepsData.length - 1) ? 'Finish' : 'Next';
    }

    function startTutorial() {
        currentStep = 0;
        tutorialOverlay.classList.add('active');
        showTutorialStep(0);
    }

    function closeTutorial() {
        tutorialOverlay.classList.remove('active');
        $$('.highlight-pulse').forEach(el => el.classList.remove('highlight-pulse'));
        localStorage.setItem('trancit_tutorial_seen', 'true');
    }

    if (nextTutorialBtn) {
        nextTutorialBtn.addEventListener('click', () => {
            if (currentStep < tutorialStepsData.length - 1) {
                currentStep++;
                showTutorialStep(currentStep);
            } else {
                closeTutorial();
            }
        });
    }
    if (skipTutorialBtn) skipTutorialBtn.addEventListener('click', closeTutorial);
    if (helpBtn) helpBtn.addEventListener('click', startTutorial);

    const hasSeen = localStorage.getItem('trancit_tutorial_seen');
    if (!hasSeen) setTimeout(startTutorial, 1000);

    // === MOBILE TAB BAR (Updated for 3 tabs) ===
    const tabPlan = $('#tabPlan');
    const tabExplore = $('#tabExplore');
    const tabJeepneys = $('#tabJeepneys');
    const panelSidebar = $('.sidebar');

    if (tabPlan && tabExplore && tabJeepneys) {
        function handleMobileTabSwitch(mode) {
            // Remove active from all tabs
            [tabPlan, tabExplore, tabJeepneys].forEach(t => t.classList.remove('active'));
            
            // Show sidebar panel
            panelSidebar.classList.add('active-panel');
            
            // Set active tab and switch mode
            if (mode === 'plan') {
                tabPlan.classList.add('active');
                switchMode('plan');
            } else if (mode === 'explore') {
                tabExplore.classList.add('active');
                switchMode('explore');
            } else {
                tabJeepneys.classList.add('active');
                switchMode('suggestions');
            }
        }
        
        tabPlan.addEventListener('click', () => handleMobileTabSwitch('plan'));
        tabExplore.addEventListener('click', () => handleMobileTabSwitch('explore'));
        tabJeepneys.addEventListener('click', () => handleMobileTabSwitch('suggestions'));
    }

    // === Geolocation Detection (FIXED) ===
    detectBtn?.addEventListener('click', () => {
        if (!navigator.geolocation) return alertMsg('Geolocation not supported.');
        originInput.value = 'Detecting location...';

        navigator.geolocation.getCurrentPosition(async pos => {
            const { latitude: lat, longitude: lon } = pos.coords;
            originLat.value = lat;
            originLon.value = lon;
            toggleNavigateButton();

            try {
                const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}`);
                const data = await res.json();
                const addr = data?.display_name || `Lat: ${lat.toFixed(5)}, Lon: ${lon.toFixed(5)}`;
                originInput.value = addr;

                // --- ADDED: Send PIN Command to Map ---
                if (mapIframe && mapIframe.contentWindow) {
                    mapIframe.contentWindow.postMessage({
                        type: 'DRAW_PIN',
                        mode: 'origin',
                        lat: lat,
                        lng: lon,
                        label: addr
                    }, '*');
                }

            } catch {
                alertMsg('Unable to retrieve address, but location saved.');
            }
        }, err => {
            console.error(err);
            alertMsg('Location detection failed.');
        }, { enableHighAccuracy: true, timeout: 7000 });
    });

    let debounce;
    destinationInput?.addEventListener('input', () => {
        clearTimeout(debounce);
        const query = destinationInput.value.trim();
        if (query.length < 3) return (suggestionsContainer.style.display = 'none');

        debounce = setTimeout(async () => {
            try {
                const viewbox = '123.70,10.55,124.10,10.10';
                const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=5&viewbox=${viewbox}&bounded=1&countrycodes=ph`;
                const res = await fetch(url);
                const results = await res.json();

                suggestionsContainer.innerHTML = '';
                if (!results.length) {
                    suggestionsContainer.innerHTML = '<div class="destination-suggestions-item">No results found</div>';
                    return;
                }

                results.forEach(item => {
                    const div = document.createElement('div');
                    div.className = 'destination-suggestions-item';
                    const cleanName = item.display_name.replace(', Central Visayas, Philippines', '').replace(', Philippines', '');
                    div.textContent = cleanName;

                    div.addEventListener('click', () => {
                        destinationInput.value = cleanName;
                        destLat.value = item.lat;
                        destLon.value = item.lon;
                        suggestionsContainer.style.display = 'none';
                        toggleNavigateButton();

                        if (mapIframe && mapIframe.contentWindow) {
                            mapIframe.contentWindow.postMessage({
                                type: 'DRAW_PIN', mode: 'destination', lat: item.lat, lng: item.lon, label: cleanName
                            }, '*');
                        }
                    });
                    suggestionsContainer.appendChild(div);
                });
                suggestionsContainer.style.display = 'block';
            } catch (error) {
                console.error("Search error:", error);
            }
        }, 400);
    });

    document.addEventListener('click', (e) => {
        if (!suggestionsContainer.contains(e.target) && e.target !== destinationInput)
            suggestionsContainer.style.display = 'none';
    });

    // --- MODIFICATION: Rewritten Reset Logic --- //
    resetFormBtn?.addEventListener('click', () => {
        // 1. Clear form inputs
        routeForm.reset();
        originLat.value = '';
        originLon.value = '';
        destLat.value = '';
        destLon.value = '';

        // 2. Reset the results display
        calculatedFareEl.textContent = '₱0.00';
        if (calculatedStudentFareEl) calculatedStudentFareEl.textContent = '₱0.00';
        calculatedTimeEl.textContent = '-- min';
        calculatedDistanceEl.textContent = '-- km';
        calculatedTransportEl.textContent = '--';

        // 3. Hide alternative routes and Google routes
        alternativeRoutesContainer.style.display = 'none';
        alternativeRoutesList.innerHTML = '';
        
        const googleRoutesContainer = document.getElementById('googleRoutesContainer');
        if (googleRoutesContainer) googleRoutesContainer.style.display = 'none';
        const googleRouteDetails = document.getElementById('googleRouteDetails');
        if (googleRouteDetails) googleRouteDetails.style.display = 'none';
        window.currentGoogleRoutes = {};
        activeGoogleMode = null;
        
        // 4. Clear any routes on the map
        clearCurrentRoute();
        if (getMapObjects()) {
            mapIframe.contentWindow.postMessage({ type: 'CLEAR_PINS' }, '*');
        }

        // 5. Disable buttons
        toggleNavigateButton();
        if (saveMyRouteBtn) saveMyRouteBtn.disabled = true;

        // 6. Clear URL parameters
        window.history.replaceState({}, '', window.location.pathname);
    });

    if (resetSuggestBtn) {
        resetSuggestBtn.addEventListener('click', () => {
            // 1. Clear Text Inputs
            if (suggestOriginInput) suggestOriginInput.value = '';
            const suggestDestInput = $('#suggest_destination');
            if (suggestDestInput) suggestDestInput.value = '';
            if (suggestNotesInput) suggestNotesInput.value = '';

            // 2. Reset Dropdown
            if (suggestCodeSelect) suggestCodeSelect.selectedIndex = 0;

            // 3. Clear Hidden Coordinate Inputs
            const hiddenIds = [
                'suggest_origin_latitude', 'suggest_origin_longitude',
                'suggest_destination_latitude', 'suggest_destination_longitude'
            ];
            hiddenIds.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });

            // 4. Optional: Clear map pins 
            // (Only if you want to remove the markers from the map too)
            if (getMapObjects()) {
                mapIframe.contentWindow.postMessage({ type: 'CLEAR_PINS' }, '*');
            }
        });
    }
    
    // --- MODIFICATION: Added Swap Logic --- //
    swapLocationsBtn?.addEventListener('click', () => {
        // Swap text values
        const tempOriginText = originInput.value;
        originInput.value = destinationInput.value;
        destinationInput.value = tempOriginText;

        // Swap latitude values
        const tempOriginLat = originLat.value;
        originLat.value = destLat.value;
        destLat.value = tempOriginLat;

        // Swap longitude values
        const tempOriginLon = originLon.value;
        originLon.value = destLon.value;
        destLon.value = tempOriginLon;
        
        // Update map pins if map is ready
        if (getMapObjects()) {
            // Clear old pins first
            mapIframe.contentWindow.postMessage({ type: 'CLEAR_PINS' }, '*');

            // Draw new pins
            if (originLat.value && originLon.value) {
                mapIframe.contentWindow.postMessage({
                    type: 'DRAW_PIN', mode: 'origin', lat: originLat.value, lng: originLon.value, label: originInput.value
                }, '*');
            }
            if (destLat.value && destLon.value) {
                mapIframe.contentWindow.postMessage({
                    type: 'DRAW_PIN', mode: 'destination', lat: destLat.value, lng: destLon.value, label: destinationInput.value
                }, '*');
            }
        }
    });

    if (saveMyRouteBtn) {
        saveMyRouteBtn.addEventListener('click', () => {
            const formData = new FormData(routeForm);
            performSave('/routes/save_current_route/', formData);
        });
    }

    // 1. Mode Switching (3 tabs: plan, explore, suggestions)
    function switchMode(mode) {
        // Hide all sections first
        if (planSection) planSection.style.display = 'none';
        if (exploreSection) exploreSection.style.display = 'none';
        if (suggestionsSection) suggestionsSection.style.display = 'none';
        
        // Reset all tab styles
        const allTabs = [modePlanBtn, modeExploreBtn, modeSuggestionsBtn];
        allTabs.forEach(tab => {
            if (tab) {
                tab.classList.remove('primary', 'active');
            }
        });
        
        // Show selected section and style its tab
        if (mode === 'plan') {
            if (planSection) planSection.style.display = 'block';
            if (modePlanBtn) modePlanBtn.classList.add('primary', 'active');
            clearExplorerLayers();
        } else if (mode === 'explore') {
            if (exploreSection) exploreSection.style.display = 'block';
            if (modeExploreBtn) modeExploreBtn.classList.add('primary', 'active');
            if (explorerSelect && explorerSelect.options.length <= 1) loadJeepCodes();
        } else if (mode === 'suggestions') {
            if (suggestionsSection) suggestionsSection.style.display = 'block';
            if (modeSuggestionsBtn) modeSuggestionsBtn.classList.add('primary', 'active');
        }
    }

    if (modePlanBtn) modePlanBtn.addEventListener('click', () => switchMode('plan'));
    if (modeExploreBtn) modeExploreBtn.addEventListener('click', () => switchMode('explore'));
    if (modeSuggestionsBtn) modeSuggestionsBtn.addEventListener('click', () => switchMode('suggestions'));
    
    // Suggestions search/filter functionality
    if (suggestionsSearchInput) {
        suggestionsSearchInput.addEventListener('input', (e) => {
            const query = e.target.value.toLowerCase().trim();
            const cards = document.querySelectorAll('#jeepneySuggestionsList .suggestion-card');
            
            cards.forEach(card => {
                const code = card.dataset.code || '';
                const origin = card.dataset.origin || '';
                const dest = card.dataset.dest || '';
                
                if (query === '' || code.includes(query) || origin.includes(query) || dest.includes(query)) {
                    card.classList.remove('hidden');
                } else {
                    card.classList.add('hidden');
                }
            });
        });
    }

    async function loadJeepCodes() {
        try {
            const res = await fetch('/routes/get_jeep_codes/');
            const data = await res.json();
            explorerSelect.innerHTML = '<option value="">-- Select Code --</option>';
            data.codes.forEach(code => {
                const opt = document.createElement('option');
                opt.value = code;
                opt.textContent = code;
                explorerSelect.appendChild(opt);
            });
        } catch (err) {
            console.error('Failed to load codes', err);
            explorerSelect.innerHTML = '<option value="">Error loading</option>';
        }
    }

    if (explorerSelect) {
        explorerSelect.addEventListener('change', async () => {
            const code = explorerSelect.value;
            
            // If "Select Code" (empty) is chosen, hide everything
            if (!code) {
                explorerDetails.style.display = 'none';
                if (typeof clearExplorerLayers === 'function') clearExplorerLayers();
                return;
            }

            // --- START LOADING STATE ---
            // 1. Disable input to prevent multiple clicks
            explorerSelect.disabled = true;
            document.body.style.cursor = 'wait'; // Show spinner cursor

            // 2. Show the details card immediately with placeholder text
            explorerDetails.style.display = 'block';
            expCodeDisplay.textContent = `Loading ${code}...`;
            expCodeDisplay.style.backgroundColor = '#ccc'; // Grey out the badge
            expDescDisplay.textContent = "Fetching route path and stops...";
            expStopCount.textContent = "--";
            
            // 3. Clear the map temporarily
            if (typeof clearExplorerLayers === 'function') clearExplorerLayers();

            try {
                const res = await fetch(`/routes/get_jeepney_route_details/?code=${code}`);
                const data = await res.json();

                if (data.error) throw new Error(data.error);

                // --- UPDATE UI WITH DATA ---
                expCodeDisplay.textContent = data.code;
                expCodeDisplay.style.backgroundColor = ''; // Restore original color (CSS)
                expDescDisplay.textContent = data.description;
                expStopCount.textContent = data.stops.length; 

                // Draw on Map
                drawExplorerRoute(data, data.code);

            } catch (err) {
                console.error(err);
                alertMsg(err.message || "Failed to load route.");
                explorerDetails.style.display = 'none'; // Hide details if it failed
            } finally {
                // --- END LOADING STATE ---
                // Always run this, success or fail
                explorerSelect.disabled = false;
                document.body.style.cursor = 'default';
            }
        });
    }

    function clearExplorerLayers() {
        // Clear Mapbox explorer layers
        if (mapboxMap) {
            if (mapboxMap.getLayer('explorer-route')) {
                mapboxMap.removeLayer('explorer-route');
            }
            if (mapboxMap.getSource('explorer-route')) {
                mapboxMap.removeSource('explorer-route');
            }
        }
        // Clear explorer markers
        if (window.explorerMarkers) {
            window.explorerMarkers.forEach(m => m.remove());
            window.explorerMarkers = [];
        }
    }

    function drawExplorerRoute(routeData, code) {
        if (!mapboxMap) return alertMsg("Map not ready.");
        
        clearExplorerLayers();
        
        // Initialize markers array
        window.explorerMarkers = [];
        
        // 1. Draw the Road Path
        // routeData.geometry contains the path coordinates [[lat, lng], ...]
        const geometry = routeData.geometry || [];
        if (geometry.length > 0) {
            // Convert [lat, lng] to [lng, lat] for Mapbox
            const coordinates = geometry.map(coord => [coord[1], coord[0]]);
            
            mapboxMap.addSource('explorer-route', {
                type: 'geojson',
                data: {
                    type: 'Feature',
                    geometry: {
                        type: 'LineString',
                        coordinates: coordinates
                    }
                }
            });
            
            mapboxMap.addLayer({
                id: 'explorer-route',
                type: 'line',
                source: 'explorer-route',
                layout: {
                    'line-join': 'round',
                    'line-cap': 'round'
                },
                paint: {
                    'line-color': '#FF5722',
                    'line-width': 5,
                    'line-opacity': 0.8
                }
            });
        }

        const stops = routeData.stops || [];
        
        // 2. Start Marker (Green)
        if (stops.length > 0) {
            const start = stops[0];
            const startEl = document.createElement('div');
            startEl.className = 'mapbox-marker origin';
            startEl.innerHTML = '<i class="fa-solid fa-play" style="font-size: 12px;"></i>';
            
            const startMarker = new mapboxgl.Marker(startEl)
                .setLngLat([start.lng, start.lat])
                .setPopup(new mapboxgl.Popup().setHTML(`<b>Start:</b> ${start.name}`))
                .addTo(mapboxMap);
            window.explorerMarkers.push(startMarker);
        }

        // 3. End Marker (Red)
        if (stops.length > 1) {
            const end = stops[stops.length - 1];
            const endEl = document.createElement('div');
            endEl.className = 'mapbox-marker destination';
            endEl.innerHTML = '<i class="fa-solid fa-flag-checkered" style="font-size: 12px;"></i>';
            
            const endMarker = new mapboxgl.Marker(endEl)
                .setLngLat([end.lng, end.lat])
                .setPopup(new mapboxgl.Popup().setHTML(`<b>End:</b> ${end.name}`))
                .addTo(mapboxMap);
            window.explorerMarkers.push(endMarker);
        }

        // 4. Intermediate Stops (Small circles)
        for (let i = 1; i < stops.length - 1; i++) {
            const stop = stops[i];
            const stopEl = document.createElement('div');
            stopEl.style.cssText = 'width: 10px; height: 10px; background: white; border: 2px solid #FF5722; border-radius: 50%;';
            
            const stopMarker = new mapboxgl.Marker(stopEl)
                .setLngLat([stop.lng, stop.lat])
                .setPopup(new mapboxgl.Popup().setHTML(`${code} Stop: ${stop.name}`))
                .addTo(mapboxMap);
            window.explorerMarkers.push(stopMarker);
        }

        // Fit bounds to show all stops
        if (stops.length > 0) {
            const bounds = new mapboxgl.LngLatBounds();
            stops.forEach(stop => bounds.extend([stop.lng, stop.lat]));
            mapboxMap.fitBounds(bounds, { padding: 60 });
        }
    }

    if (pinSuggestOriginBtn) {
        pinSuggestOriginBtn.addEventListener('click', () => {
            if (mapIframe && mapIframe.contentWindow) {
                mapIframe.contentWindow.postMessage({ type: 'SET_PIN_MODE', mode: 'suggest_origin' }, '*');
                alertMsg('Click map to set Origin');
            }
        });
    }

    if (pinSuggestDestBtn) {
        pinSuggestDestBtn.addEventListener('click', () => {
            if (mapIframe && mapIframe.contentWindow) {
                mapIframe.contentWindow.postMessage({ type: 'SET_PIN_MODE', mode: 'suggest_destination' }, '*');
                alertMsg('Click map to set Destination');
            }
        });
    }

    if (detectSuggestBtn) {
        detectSuggestBtn.addEventListener('click', () => {
            if (!navigator.geolocation) return alertMsg('Geolocation not supported.');
            
            suggestOriginInput.value = 'Detecting...';
            
            navigator.geolocation.getCurrentPosition(async pos => {
                const { latitude: lat, longitude: lon } = pos.coords;
                
                // Set hidden inputs
                if(suggestOriginLat) suggestOriginLat.value = lat;
                if(suggestOriginLon) suggestOriginLon.value = lon;

                try {
                    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}`);
                    const data = await res.json();
                    const addr = data?.display_name || `Lat: ${lat.toFixed(5)}, Lon: ${lon.toFixed(5)}`;
                    suggestOriginInput.value = addr;

                    // Update Map Pin
                    if (mapIframe && mapIframe.contentWindow) {
                        mapIframe.contentWindow.postMessage({
                            type: 'DRAW_PIN',
                            mode: 'suggest_origin', // Use our new mode
                            lat: lat,
                            lng: lon,
                            label: addr
                        }, '*');
                    }
                } catch {
                    suggestOriginInput.value = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
                    alertMsg('Location detected (Address lookup failed)');
                }
            }, err => {
                console.error(err);
                suggestOriginInput.value = '';
                alertMsg('Location detection failed.');
            }, { enableHighAccuracy: true, timeout: 7000 });
        });
    }

    if (suggestRouteForm) {
        suggestRouteForm.addEventListener('submit', function() {
            // This event only fires if the browser's built-in validation passes
            const submitBtn = suggestRouteForm.querySelector('button[type="submit"]');
            
            if (submitBtn) {
                // 1. Disable the button to prevent double-clicks
                submitBtn.disabled = true;
                
                // 2. Change text to show loading state
                // We keep the width consistent or let it expand slightly
                submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Submitting...';
                submitBtn.style.cursor = 'wait';
                submitBtn.style.opacity = '0.7';
            }
        });
    }
});

// === GOOGLE MAPS INITIALIZATION (Global scope for callback) ===
function initGoogleMap() {
    const mapContainer = document.getElementById('google-map');
    const foliumContainer = document.getElementById('folium-map-container');
    const mapLoader = document.getElementById('map-loader');
    
    if (!mapContainer) {
        console.error('Google Maps container not found');
        return;
    }
    
    // Get map configuration from window
    const config = window.MAP_CONFIG || {};
    const centerLat = config.centerLat || 10.3157;
    const centerLon = config.centerLon || 123.8854;
    
    // Initialize Google Map
    window.googleMap = new google.maps.Map(mapContainer, {
        center: { lat: centerLat, lng: centerLon },
        zoom: 14,
        mapTypeId: 'roadmap',
        mapTypeControl: true,
        mapTypeControlOptions: {
            style: google.maps.MapTypeControlStyle.HORIZONTAL_BAR,
            position: google.maps.ControlPosition.TOP_RIGHT,
            mapTypeIds: ['roadmap', 'satellite', 'hybrid']
        },
        streetViewControl: true,
        fullscreenControl: true,
        zoomControl: true,
        zoomControlOptions: {
            position: google.maps.ControlPosition.RIGHT_CENTER
        },
        styles: [
            {
                featureType: 'transit.station.bus',
                stylers: [{ visibility: 'on' }]
            },
            {
                featureType: 'transit.line',
                stylers: [{ visibility: 'on' }]
            }
        ]
    });
    
    // Initialize Directions Service and Renderer
    window.directionsService = new google.maps.DirectionsService();
    window.directionsRenderer = new google.maps.DirectionsRenderer({
        map: window.googleMap,
        suppressMarkers: false,
        polylineOptions: {
            strokeColor: '#1a73e8',
            strokeWeight: 5,
            strokeOpacity: 0.8
        }
    });
    
    // Hide Folium map container
    if (foliumContainer) {
        foliumContainer.style.display = 'none';
    }
    
    // Hide loader
    if (mapLoader) {
        mapLoader.style.display = 'none';
    }
    
    // Add click listener for pinning locations
    window.googleMap.addListener('click', function(event) {
        const lat = event.latLng.lat();
        const lng = event.latLng.lng();
        
        if (window.mapClickMode) {
            handleMapClick(lat, lng, window.mapClickMode);
            window.mapClickMode = null;
        }
    });
    
    // Add initial markers if origin/destination are set
    if (config.originLat && config.originLon) {
        addOriginMarker(config.originLat, config.originLon, config.originText || 'Origin');
    }
    if (config.destLat && config.destLon) {
        addDestMarker(config.destLat, config.destLon, config.destText || 'Destination');
    }
    
    // If both are set, calculate and display route
    if (config.originLat && config.originLon && config.destLat && config.destLon) {
        calculateGoogleRoute(
            { lat: config.originLat, lng: config.originLon },
            { lat: config.destLat, lng: config.destLon }
        );
    }
    
    console.log('✅ Google Maps initialized successfully');
}

// Add origin marker
function addOriginMarker(lat, lng, title) {
    if (window.originMarker) {
        window.originMarker.setMap(null);
    }
    window.originMarker = new google.maps.Marker({
        position: { lat: lat, lng: lng },
        map: window.googleMap,
        title: title || 'Origin',
        icon: {
            url: 'http://maps.google.com/mapfiles/ms/icons/blue-dot.png'
        },
        animation: google.maps.Animation.DROP
    });
    
    const infoWindow = new google.maps.InfoWindow({
        content: `<div style="font-weight:bold;">📍 Origin</div><div>${title || 'Start Point'}</div>`
    });
    window.originMarker.addListener('click', () => infoWindow.open(window.googleMap, window.originMarker));
}

// Add destination marker  
function addDestMarker(lat, lng, title) {
    if (window.destMarker) {
        window.destMarker.setMap(null);
    }
    window.destMarker = new google.maps.Marker({
        position: { lat: lat, lng: lng },
        map: window.googleMap,
        title: title || 'Destination',
        icon: {
            url: 'http://maps.google.com/mapfiles/ms/icons/red-dot.png'
        },
        animation: google.maps.Animation.DROP
    });
    
    const infoWindow = new google.maps.InfoWindow({
        content: `<div style="font-weight:bold;">🏁 Destination</div><div>${title || 'End Point'}</div>`
    });
    window.destMarker.addListener('click', () => infoWindow.open(window.googleMap, window.destMarker));
}

// Handle map click for pinning
function handleMapClick(lat, lng, mode) {
    let latInput, lonInput, textInput;
    
    if (mode === 'origin') {
        latInput = document.getElementById('id_origin_latitude');
        lonInput = document.getElementById('id_origin_longitude');
        textInput = document.querySelector('input[name="origin"]');
        addOriginMarker(lat, lng, 'Origin');
    } else if (mode === 'destination') {
        latInput = document.getElementById('id_destination_latitude');
        lonInput = document.getElementById('id_destination_longitude');
        textInput = document.querySelector('input[name="destination"]');
        addDestMarker(lat, lng, 'Destination');
    } else if (mode === 'suggest_origin') {
        latInput = document.getElementById('suggest_origin_latitude');
        lonInput = document.getElementById('suggest_origin_longitude');
        textInput = document.getElementById('suggest_origin');
        addOriginMarker(lat, lng, 'Suggest Origin');
    } else if (mode === 'suggest_destination') {
        latInput = document.getElementById('suggest_destination_latitude');
        lonInput = document.getElementById('suggest_destination_longitude');
        textInput = document.getElementById('suggest_destination');
        addDestMarker(lat, lng, 'Suggest Destination');
    }
    
    if (latInput && lonInput) {
        latInput.value = lat.toFixed(6);
        lonInput.value = lng.toFixed(6);
    }
    
    // Reverse geocode to get address
    const geocoder = new google.maps.Geocoder();
    geocoder.geocode({ location: { lat: lat, lng: lng } }, (results, status) => {
        if (status === 'OK' && results[0] && textInput) {
            textInput.value = results[0].formatted_address;
        } else if (textInput) {
            textInput.value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        }
    });
    
    window.googleMap.panTo({ lat: lat, lng: lng });
}

// Calculate and display route on Google Maps
function calculateGoogleRoute(origin, destination, travelMode = 'TRANSIT') {
    if (!window.directionsService || !window.directionsRenderer) {
        console.error('Directions service not ready');
        return;
    }
    
    const request = {
        origin: origin,
        destination: destination,
        travelMode: google.maps.TravelMode[travelMode],
        transitOptions: {
            modes: ['BUS'],
            routingPreference: 'FEWER_TRANSFERS'
        },
        provideRouteAlternatives: true
    };
    
    window.directionsService.route(request, (result, status) => {
        if (status === 'OK') {
            window.directionsRenderer.setDirections(result);
            console.log('✅ Route calculated successfully');
        } else {
            console.warn('Directions request failed:', status);
            // Try with DRIVING as fallback
            if (travelMode === 'TRANSIT') {
                calculateGoogleRoute(origin, destination, 'DRIVING');
            }
        }
    });
}

// Draw jeepney route on Google Maps (for local data)
function drawJeepneyRouteOnGoogleMap(routeData) {
    // Clear existing route
    clearGoogleMapRoute();
    
    if (!window.googleMap) return;
    
    const pathCoords = [];
    const markers = [];
    
    // Build path from coordinates
    if (routeData.board_coords) {
        pathCoords.push({ lat: routeData.board_coords[0], lng: routeData.board_coords[1] });
    }
    if (routeData.transfer_coords) {
        pathCoords.push({ lat: routeData.transfer_coords[0], lng: routeData.transfer_coords[1] });
    }
    if (routeData.alight_coords) {
        pathCoords.push({ lat: routeData.alight_coords[0], lng: routeData.alight_coords[1] });
    }
    
    if (pathCoords.length < 2) return;
    
    // For transfer routes, draw two colored legs
    if (routeData.type === 'transfer' && pathCoords.length === 3) {
        // Leg 1: Green
        const leg1 = new google.maps.Polyline({
            path: [pathCoords[0], pathCoords[1]],
            geodesic: true,
            strokeColor: '#16a34a',
            strokeOpacity: 0.9,
            strokeWeight: 6
        });
        leg1.setMap(window.googleMap);
        window.currentRoutePolylines = window.currentRoutePolylines || [];
        window.currentRoutePolylines.push(leg1);
        
        // Leg 2: Blue  
        const leg2 = new google.maps.Polyline({
            path: [pathCoords[1], pathCoords[2]],
            geodesic: true,
            strokeColor: '#2563eb',
            strokeOpacity: 0.9,
            strokeWeight: 6
        });
        leg2.setMap(window.googleMap);
        window.currentRoutePolylines.push(leg2);
    } else {
        // Direct route - single green line
        const polyline = new google.maps.Polyline({
            path: pathCoords,
            geodesic: true,
            strokeColor: '#16a34a',
            strokeOpacity: 0.9,
            strokeWeight: 6
        });
        polyline.setMap(window.googleMap);
        window.currentRoutePolylines = window.currentRoutePolylines || [];
        window.currentRoutePolylines.push(polyline);
    }
    
    // Add markers
    if (routeData.board_coords) {
        const boardMarker = new google.maps.Marker({
            position: pathCoords[0],
            map: window.googleMap,
            label: { text: 'B', color: 'white', fontWeight: 'bold' },
            icon: {
                path: google.maps.SymbolPath.CIRCLE,
                fillColor: '#16a34a',
                fillOpacity: 1,
                strokeColor: 'white',
                strokeWeight: 2,
                scale: 12
            },
            title: `Board: ${routeData.board_at || 'Start'}`
        });
        window.currentAltMarkers = window.currentAltMarkers || [];
        window.currentAltMarkers.push(boardMarker);
    }
    
    if (routeData.transfer_coords && routeData.transfer_at) {
        const transferMarker = new google.maps.Marker({
            position: pathCoords[1],
            map: window.googleMap,
            label: { text: 'T', color: 'white', fontWeight: 'bold' },
            icon: {
                path: google.maps.SymbolPath.CIRCLE,
                fillColor: '#f59e0b',
                fillOpacity: 1,
                strokeColor: 'white',
                strokeWeight: 2,
                scale: 12
            },
            title: `Transfer: ${routeData.transfer_at}`
        });
        window.currentAltMarkers.push(transferMarker);
    }
    
    if (routeData.alight_coords) {
        const alightIdx = pathCoords.length - 1;
        const alightMarker = new google.maps.Marker({
            position: pathCoords[alightIdx],
            map: window.googleMap,
            label: { text: 'A', color: 'white', fontWeight: 'bold' },
            icon: {
                path: google.maps.SymbolPath.CIRCLE,
                fillColor: '#dc2626',
                fillOpacity: 1,
                strokeColor: 'white',
                strokeWeight: 2,
                scale: 12
            },
            title: `Alight: ${routeData.alight_at || 'Destination'}`
        });
        window.currentAltMarkers.push(alightMarker);
    }
    
    // Fit bounds to show all markers
    const bounds = new google.maps.LatLngBounds();
    pathCoords.forEach(coord => bounds.extend(coord));
    window.googleMap.fitBounds(bounds, { padding: 50 });
}

// Clear route from Google Maps
function clearGoogleMapRoute() {
    if (window.currentRoutePolylines) {
        window.currentRoutePolylines.forEach(p => p.setMap(null));
        window.currentRoutePolylines = [];
    }
    if (window.currentAltMarkers) {
        window.currentAltMarkers.forEach(m => m.setMap(null));
        window.currentAltMarkers = [];
    }
    if (window.directionsRenderer) {
        window.directionsRenderer.setDirections({ routes: [] });
    }
}

// Set map click mode (called from main script)
function setGoogleMapClickMode(mode) {
    window.mapClickMode = mode;
    if (window.googleMap) {
        window.googleMap.setOptions({ draggableCursor: 'crosshair' });
        // Reset cursor after 10 seconds if no click
        setTimeout(() => {
            if (window.mapClickMode === mode) {
                window.mapClickMode = null;
                window.googleMap.setOptions({ draggableCursor: null });
            }
        }, 10000);
    }
}