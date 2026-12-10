// Серверы Overpass: если один занят, пробуем следующий
const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const NOMINATIM_URL = "https://nominatim.openstreetmap.org";

const searchForm = document.getElementById("searchForm");
const searchInput = document.getElementById("searchInput");
const suggestions = document.getElementById("suggestions");
const locateButton = document.getElementById("locateButton");

const placeName = document.getElementById("placeName");
const coords = document.getElementById("coords");
const nearbyTab = document.getElementById("nearbyTab");
const savedTab = document.getElementById("savedTab");
const savedCount = document.getElementById("savedCount");
const nearbyBlock = document.getElementById("nearbyBlock");
const savedBlock = document.getElementById("savedBlock");
const vibeButtons = document.querySelectorAll(".vibe");
const radiusSelect = document.getElementById("radiusSelect");
const resultInfo = document.getElementById("resultInfo");
const message = document.getElementById("message");
const messageTitle = document.getElementById("messageTitle");
const messageText = document.getElementById("messageText");
const list = document.getElementById("list");

// Вайбы: какие теги OpenStreetMap искать
const vibes = {
  chill: { emoji: "☕", tags: ['["amenity"="cafe"]'] },
  outdoor: { emoji: "🌳", tags: ['["leisure"="park"]', '["leisure"="garden"]'] },
  culture: { emoji: "🎨", tags: ['["tourism"="museum"]', '["tourism"="gallery"]', '["amenity"="theatre"]', '["amenity"="arts_centre"]'] },
  food: { emoji: "🍔", tags: ['["amenity"="restaurant"]', '["amenity"="fast_food"]'] },
  night: { emoji: "🌙", tags: ['["amenity"="bar"]', '["amenity"="pub"]', '["amenity"="cinema"]', '["amenity"="nightclub"]'] },
};

// Бишкек — если геолокация не сработала
const DEFAULT_LAT = 42.8746;
const DEFAULT_LON = 74.5698;

let userLat = DEFAULT_LAT;
let userLon = DEFAULT_LON;
let activeVibe = "chill";
let showingSaved = false;
let markers = {};
let saved = JSON.parse(localStorage.getItem("savedPlaces")) || [];


// Карта Leaflet с плитками OpenStreetMap (тёмными их делает CSS-фильтр)
const map = L.map("map", { zoomControl: false }).setView([DEFAULT_LAT, DEFAULT_LON], 14);
L.control.zoom({ position: "bottomright" }).addTo(map);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: "&copy; OpenStreetMap",
  maxZoom: 19,
}).addTo(map);

const meIcon = L.divIcon({ className: "", html: '<div class="me"></div>', iconSize: [22, 22] });
const meMarker = L.marker([DEFAULT_LAT, DEFAULT_LON], { icon: meIcon }).addTo(map);
const placesLayer = L.layerGroup().addTo(map);


// Запрос к API: fetch → проверка ответа → JSON
async function getData(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Ошибка запроса");
  const data = await response.json();
  return data;
}

// Запрос мест к Overpass API (POST), по очереди к каждому серверу
async function getPlacesData(query) {
  for (let server of OVERPASS_SERVERS) {
    try {
      const response = await fetch(server, {
        method: "POST",
        body: "data=" + encodeURIComponent(query),
        signal: AbortSignal.timeout(15000), // ждём максимум 15 секунд
      });
      if (!response.ok) throw new Error("Ошибка запроса");
      const data = await response.json();
      return data;
    } catch (error) {
      console.error("Overpass не ответил:", server, error);
    }
  }
  throw new Error("Все серверы Overpass заняты");
}

// Расстояние между двумя точками в метрах (формула гаверсинуса)
function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(meters) {
  if (meters < 1000) return Math.round(meters) + " m";
  return (meters / 1000).toFixed(1) + " km";
}

function showMessage(title, text) {
  messageTitle.textContent = title;
  messageText.textContent = text;
  message.hidden = false;
}

function hideMessage() {
  message.hidden = true;
}

function isSaved(id) {
  return saved.some(function (item) {
    return item.id === id;
  });
}

function saveToStorage() {
  localStorage.setItem("savedPlaces", JSON.stringify(saved));
  savedCount.textContent = saved.length;
}

function toggleSave(place) {
  if (isSaved(place.id)) {
    saved = saved.filter(function (item) {
      return item.id !== place.id;
    });
  } else {
    place.note = "";
    saved.push(place);
  }
  saveToStorage();
}


// 1. Где я? — Geolocation API браузера
function locateMe() {
  placeName.textContent = "Finding you…";

  if (!navigator.geolocation) {
    setLocation(DEFAULT_LAT, DEFAULT_LON, "Bishkek (default)");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    function (position) {
      setLocation(position.coords.latitude, position.coords.longitude);
    },
    function () {
      // пользователь запретил доступ — показываем Бишкек
      setLocation(DEFAULT_LAT, DEFAULT_LON, "Bishkek (default)");
    }
  );
}

function setLocation(lat, lon, name) {
  userLat = lat;
  userLon = lon;
  map.setView([lat, lon], 15);
  meMarker.setLatLng([lat, lon]);
  coords.textContent = lat.toFixed(4) + ", " + lon.toFixed(4);

  if (name) {
    placeName.textContent = name;
  } else {
    loadPlaceName(lat, lon);
  }

  if (showingSaved) {
    showSaved();
  } else {
    loadPlaces();
  }
}

// 2. Название места по координатам — Nominatim reverse
async function loadPlaceName(lat, lon) {
  try {
    const data = await getData(NOMINATIM_URL + "/reverse?format=json&accept-language=en&zoom=16&lat=" + lat + "&lon=" + lon);
    const a = data.address;
    const area = a.suburb || a.neighbourhood || a.road || "";
    const city = a.city || a.town || a.village || "";
    placeName.textContent = area && city ? area + ", " + city : (city || data.display_name.split(",")[0]);
  } catch (error) {
    console.error(error);
    placeName.textContent = "Your location";
  }
}

// 3. Места рядом — Overpass API
async function loadPlaces() {
  list.innerHTML = "";
  placesLayer.clearLayers();
  resultInfo.textContent = "";
  showMessage("Looking around…", "Searching places near you.");

  const radius = radiusSelect.value;
  let parts = "";
  for (let tag of vibes[activeVibe].tags) {
    parts += "nwr" + tag + "(around:" + radius + "," + userLat + "," + userLon + ");";
  }
  const query = "[out:json][timeout:15];(" + parts + ");out center 60;";

  try {
    const data = await getPlacesData(query);
    const places = [];

    for (let item of data.elements) {
      if (!item.tags || !item.tags.name) continue;

      // у точки есть lat/lon, у здания или парка — center
      const lat = item.lat || item.center.lat;
      const lon = item.lon || item.center.lon;
      const t = item.tags;

      places.push({
        id: item.type + item.id,
        name: t.name,
        type: (t.amenity || t.leisure || t.tourism).replace("_", " "),
        emoji: vibes[activeVibe].emoji,
        address: t["addr:street"] ? t["addr:street"] + " " + (t["addr:housenumber"] || "") : "",
        lat: lat,
        lon: lon,
      });
    }

    showPlaces(places.slice(0, 40));
  } catch (error) {
    console.error(error);
    showMessage("Something went wrong", "The map server is busy. Try again in a few seconds.");
  }
}

// Показ мест: карточки в списке + маркеры на карте
function showPlaces(places) {
  list.innerHTML = "";
  placesLayer.clearLayers();
  markers = {};

  for (let place of places) {
    place.distance = getDistance(userLat, userLon, place.lat, place.lon);
  }
  places.sort(function (a, b) {
    return a.distance - b.distance;
  });

  if (!showingSaved) {
    resultInfo.textContent = places.length + " places within " + radiusSelect.selectedOptions[0].text;
  }

  if (places.length === 0) {
    if (showingSaved) {
      showMessage("No saved places yet", "Tap the heart on any place to save it here.");
    } else {
      showMessage("Nothing here", "Try another vibe or a bigger radius.");
    }
    return;
  }

  hideMessage();
  const bounds = L.latLngBounds([[userLat, userLon]]);

  for (let place of places) {
    list.appendChild(createCard(place));

    const icon = L.divIcon({ className: "", html: '<div class="marker">' + place.emoji + "</div>", iconSize: [38, 38] });
    const marker = L.marker([place.lat, place.lon], { icon: icon }).addTo(placesLayer);
    marker.bindPopup(createPopup(place));
    marker.on("click", function () {
      selectPlace(place.id, false);
    });

    markers[place.id] = marker;
    bounds.extend([place.lat, place.lon]);
  }

  map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
}

function createPopup(place) {
  const box = document.createElement("div");
  const name = document.createElement("b");
  name.textContent = place.name;
  const info = document.createElement("span");
  info.textContent = place.type + " · " + formatDistance(place.distance);
  box.appendChild(name);
  box.appendChild(info);
  return box;
}

// Карточка места
function createCard(place) {
  const card = document.createElement("li");
  card.className = "place";
  card.dataset.id = place.id;

  card.innerHTML = `
    <div class="place-top">
      <div class="place-emoji"></div>
      <div class="place-info">
        <p class="place-name"></p>
        <p class="place-type"></p>
      </div>
      <button class="save-button" title="Save"><img alt="Save"></button>
    </div>
    <div class="place-bottom">
      <span class="distance"></span>
      <span class="address"><img src="img/pin.svg" alt=""><span></span></span>
      <a class="route-link" target="_blank"><img src="img/route.svg" alt="">Route</a>
    </div>
  `;

  card.querySelector(".place-emoji").textContent = place.emoji;
  card.querySelector(".place-name").textContent = place.name;
  card.querySelector(".place-type").textContent = place.type;
  card.querySelector(".distance").textContent = formatDistance(place.distance);
  card.querySelector(".address span").textContent = place.address || "No address";

  // Маршрут пешком на сайте OpenStreetMap
  card.querySelector(".route-link").href =
    "https://www.openstreetmap.org/directions?engine=fossgis_osrm_foot&route=" +
    userLat + "%2C" + userLon + "%3B" + place.lat + "%2C" + place.lon;

  const saveButton = card.querySelector(".save-button");
  const saveIcon = saveButton.querySelector("img");
  saveIcon.src = isSaved(place.id) ? "img/heart-filled.svg" : "img/heart.svg";

  saveButton.addEventListener("click", function (event) {
    event.stopPropagation();
    toggleSave(place);
    if (showingSaved) {
      showSaved();
    } else {
      saveIcon.src = isSaved(place.id) ? "img/heart-filled.svg" : "img/heart.svg";
    }
  });

  card.querySelector(".route-link").addEventListener("click", function (event) {
    event.stopPropagation();
  });

  // Заметка — только у сохранённых мест
  if (showingSaved) {
    const note = document.createElement("input");
    note.className = "note";
    note.placeholder = "Add a note: “go on Saturday”, “try the latte”…";
    note.value = place.note || "";
    note.addEventListener("click", function (event) {
      event.stopPropagation();
    });
    note.addEventListener("input", function () {
      place.note = note.value;
      saveToStorage();
    });
    card.appendChild(note);
  }

  card.addEventListener("click", function () {
    selectPlace(place.id, true);
  });

  return card;
}

// Выбор места: подсветка карточки и маркера
function selectPlace(id, moveMap) {
  for (let card of list.querySelectorAll(".place")) {
    card.classList.toggle("active", card.dataset.id === id);
  }
  for (let key in markers) {
    const element = markers[key].getElement();
    if (element) element.firstChild.classList.toggle("active", key === id);
  }

  const marker = markers[id];
  if (moveMap) {
    map.flyTo(marker.getLatLng(), 17, { duration: 0.6 });
    marker.openPopup();
  } else {
    const card = list.querySelector('[data-id="' + id + '"]');
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

// Вкладки
function showSaved() {
  showingSaved = true;
  savedTab.classList.add("active");
  nearbyTab.classList.remove("active");
  nearbyBlock.hidden = true;
  savedBlock.hidden = false;
  showPlaces(saved);
}

function showNearby() {
  showingSaved = false;
  nearbyTab.classList.add("active");
  savedTab.classList.remove("active");
  nearbyBlock.hidden = false;
  savedBlock.hidden = true;
  loadPlaces();
}

// 4. Поиск города или адреса — Nominatim search
async function searchAddress(text) {
  suggestions.innerHTML = "";
  suggestions.hidden = false;

  try {
    const data = await getData(NOMINATIM_URL + "/search?format=json&accept-language=en&limit=5&q=" + encodeURIComponent(text));

    if (data.length === 0) {
      suggestions.innerHTML = "<li>Nothing found</li>";
      return;
    }

    for (let item of data) {
      const li = document.createElement("li");
      li.textContent = item.display_name;
      li.addEventListener("click", function () {
        suggestions.hidden = true;
        searchInput.value = "";
        setLocation(Number(item.lat), Number(item.lon), item.display_name.split(",").slice(0, 2).join(","));
      });
      suggestions.appendChild(li);
    }
  } catch (error) {
    console.error(error);
    suggestions.innerHTML = "<li>Search is not available right now</li>";
  }
}


// События
searchForm.addEventListener("submit", function (event) {
  event.preventDefault();
  const text = searchInput.value.trim();
  if (text !== "") searchAddress(text);
});

document.addEventListener("click", function (event) {
  if (!searchForm.contains(event.target)) suggestions.hidden = true;
});

locateButton.addEventListener("click", locateMe);

for (let button of vibeButtons) {
  button.addEventListener("click", function () {
    for (let b of vibeButtons) b.classList.remove("active");
    button.classList.add("active");
    activeVibe = button.dataset.vibe;
    loadPlaces();
  });
}

radiusSelect.addEventListener("change", loadPlaces);
nearbyTab.addEventListener("click", showNearby);
savedTab.addEventListener("click", showSaved);

// Старт
savedCount.textContent = saved.length;
locateMe();
