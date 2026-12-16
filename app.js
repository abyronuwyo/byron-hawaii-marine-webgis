/* Hawaiian Spinner Dolphin Habitat & Conservation Explorer
   Leaflet + GeoJSON, HTML/CSS/JS. University of Wyoming WebGIS final project.
   See data & methods in the application and README for provenance. */
'use strict';

const $ = (id) => document.getElementById(id);
const ALL_BOUNDS = [[18.82, -160.38], [22.3, -154.55]];
const ISLAND_BOUNDS = {
  'Hawaiʻi Island': [[18.88,-156.15],[20.35,-154.77]],
  Maui: [[20.55,-156.72],[21.04,-155.96]]
};
const NOAA = 'https://www.fisheries.noaa.gov/resource/map/maps-proposed-time-area-closures-hawaiian-spinner-dolphins';
const STATE_META = 'https://geodata.hawaii.gov/arcgis/rest/services/CoastalMarine/MapServer/39';

let map, habitats = [], managedAreas, coast, selectedId = null;
let markerLayer, closureLayer, districtLayer, managedLayer, outlineLayer, activeBase = null;
let visibleSites = [], tileErrors = 0;
const siteMarkers = new Map();

const basemaps = {
  streets: {url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',maxZoom:19},
  satellite: {url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',attribution:'Tiles &copy; Esri — Maxar, Earthstar Geographics, and the GIS User Community',maxZoom:19}
};
const normalize = (str) => String(str).toLowerCase().normalize('NFD').replace(/[\u0300-\u036fʻ’']/g,'');
const escapeHtml = (str) => String(str ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = (url) => typeof url === 'string' && /^https?:\/\//i.test(url) ? url.replace(/^http:/i,'https:') : STATE_META;

function notice(text) { $('mapNotice').textContent = text; $('mapNotice').hidden = !text; }
function pointOf(feature) { const [lng,lat] = feature.properties.representative_point; return [lat,lng]; }
function habitatPopup(feature) {
  const p = feature.properties;
  return '<div class="popup-kicker">Documented daytime habitat</div><h3 class="popup-title">'+escapeHtml(p.name)+'</h3><div class="popup-sub">'+escapeHtml(p.island)+'</div><p class="popup-text">'+escapeHtml(p.description)+'</p><div class="popup-status"><strong>2021 proposed time-area closure</strong><br>Proposed 6 a.m.–3 p.m. HST; not an enacted closure. Approximate outline.</div><a class="popup-link" href="'+NOAA+'" target="_blank" rel="noopener">NOAA habitat maps ↗</a>';
}
function managedPopup(feature) {
  const p=feature.properties;
  return '<div class="popup-kicker">State managed area</div><h3 class="popup-title">'+escapeHtml(p.site_name || p.site_label)+'</h3><div class="popup-sub">'+escapeHtml(p.mma_designation || p.major_class)+'</div><p class="popup-text">'+escapeHtml(p.location && p.location !== 'N/A' ? p.location : 'See Hawaiʻi Division of Aquatic Resources for the full designation and restrictions.')+'</p><div class="popup-status">State inventory · June 2025<br>Confirm current regulations with DAR.</div><a class="popup-link" href="'+escapeHtml(safeUrl(p.url))+'" target="_blank" rel="noopener">Official source ↗</a>';
}
function loadDataset(name) {
  // Local script fallback permits opening index.html directly from the submitted ZIP.
  if(location.protocol === 'file:' && window.LOCAL_GIS?.[name]) return Promise.resolve(window.LOCAL_GIS[name]);
  return fetch('data/'+name+'.geojson').then(response=>{
    if(!response.ok) throw new Error('Unable to load '+name);
    return response.json();
  }).catch(error=>{
    if(window.LOCAL_GIS?.[name]) return window.LOCAL_GIS[name];
    throw error;
  });
}
function setBasemap(name) {
  if(activeBase) map.removeLayer(activeBase);
  activeBase = null;
  tileErrors=0; notice('');
  if(name === 'offline'){
    if(outlineLayer && !map.hasLayer(outlineLayer)) outlineLayer.addTo(map);
    notice('Outline basemap · saved GIS data (no external tiles).');
    return;
  }
  if(outlineLayer && !map.hasLayer(outlineLayer)) outlineLayer.addTo(map);
  const b=basemaps[name] || basemaps.streets;
  activeBase=L.tileLayer(b.url,b);
  activeBase.on('tileerror',()=>{
    tileErrors++;
    if(tileErrors===4){
      notice('Some map tiles are unavailable. Saved coastlines and GIS layers remain available; try Outline only.');
    }
  });
  activeBase.on('tileload',()=>{
    if(tileErrors===0) notice('');
  });
  activeBase.addTo(map);
}
function createMap() {
  map=L.map('map',{zoomControl:true,scrollWheelZoom:true, minZoom:5, maxZoom:19,preferCanvas:false,zoomSnap:0.5});
  // Lower pane keeps the local coastline below any live tile provider.
  map.createPane('outlinePane'); map.getPane('outlinePane').style.zIndex=180;
  map.createPane('outlineLabelPane'); map.getPane('outlineLabelPane').style.zIndex=195;
  map.createPane('managedPane'); map.getPane('managedPane').style.zIndex=390;
  map.createPane('districtPane'); map.getPane('districtPane').style.zIndex=410;
  map.createPane('closurePane'); map.getPane('closurePane').style.zIndex=420;
  map.fitBounds(ALL_BOUNDS,{padding:[32,32]});
  L.control.scale({position:'bottomleft',imperial:false,maxWidth:130}).addTo(map);
  setBasemap($('basemap').value);
  markerLayer=L.layerGroup().addTo(map);
  closureLayer=L.layerGroup().addTo(map);
  map.on('zoomend',renderMarkers);
}
function buildStateLayers() {
  const districtFeatures=[], otherFeatures=[];
  // Loop: classify the source GIS features by official designation.
  for(const feature of managedAreas.features) {
    if(feature.properties.major_class==='MLCD') districtFeatures.push(feature);
    else otherFeatures.push(feature);
  }
  districtLayer=L.geoJSON(districtFeatures,{pane:'districtPane',style:{color:'#267c55',weight:2,fillColor:'#55a776',fillOpacity:0.35},onEachFeature:(feature,layer)=>{
    layer.bindPopup(managedPopup(feature));layer.bindTooltip(escapeHtml(feature.properties.site_name||'Marine Life Conservation District'),{sticky:true});
  }}).addTo(map);
  managedLayer=L.geoJSON(otherFeatures,{pane:'managedPane',style:{color:'#5369aa',weight:1.5,fillColor:'#8295cf',fillOpacity:0.13},onEachFeature:(feature,layer)=>{
    layer.bindPopup(managedPopup(feature));layer.bindTooltip(escapeHtml(feature.properties.site_name||'Managed area'),{sticky:true});
  }});
  $('districtCount').textContent=districtFeatures.length;
}
function filteredSites(){
  const island=$('islandFilter').value, query=normalize($('searchInput').value.trim());
  return habitats.filter(f=>(island==='all'||f.properties.island===island)&&(!query||normalize(f.properties.name+' '+f.properties.island+' '+f.properties.description).includes(query)));
}
function renderList() {
  const list=$('siteList'); list.replaceChildren();
  $('resultCount').textContent=visibleSites.length+' location'+(visibleSites.length===1?'':'s');
  if(!visibleSites.length){ const p=document.createElement('p');p.className='empty';p.textContent='No matching habitats. Try another search.';list.append(p);return; }
  // Loop: dynamically create clickable list items from filtered GeoJSON features.
  for(const feature of visibleSites){
    const p=feature.properties;
    const button=document.createElement('button');
    button.type='button';button.className='site-card'+(selectedId===p.id?' active':'');
    button.setAttribute('aria-pressed',String(selectedId===p.id));
    button.innerHTML='<span class="site-icon" aria-hidden="true"></span><span class="site-text"><strong>'+escapeHtml(p.name)+'</strong><small>'+escapeHtml(p.island)+'</small></span><span class="chevron" aria-hidden="true">›</span>';
    button.addEventListener('click',()=>selectSite(feature));
    list.append(button);
  }
}
function renderMarkers() {
  if(!markerLayer||!map)return;
  markerLayer.clearLayers();siteMarkers.clear();
  if(!$('habitatToggle').checked)return;
  const groups=[];
  // Group nearby markers at regional scales so all five remain discoverable.
  for(const feature of visibleSites) {
    const pixel=map.latLngToLayerPoint(pointOf(feature));
    const group=groups.find(g=>pixel.distanceTo(g.pixel)<31);
    if(group)group.features.push(feature);
    else groups.push({pixel,features:[feature]});
  }
  for(const group of groups){
    if(group.features.length>1){
      const bounds=L.latLngBounds(group.features.map(pointOf));
      const icon=L.divIcon({className:'cluster-icon',html:'<div class="cluster-dot">'+group.features.length+'</div>',iconSize:[37,37],iconAnchor:[18.5,18.5]});
      const cluster=L.marker(bounds.getCenter(),{icon,title:group.features.length+' nearby documented habitats',keyboard:true,alt:group.features.length+' nearby habitats'}).addTo(markerLayer);
      cluster.bindTooltip(group.features.length+' habitats · click to zoom',{direction:'top',offset:[0,-16]});
      cluster.on('click',()=>map.fitBounds(bounds.pad(.25),{maxZoom:15,padding:[45,45]}));
    } else {
      const feature=group.features[0], p=feature.properties;
      const icon=L.divIcon({className:'habitat-marker',html:'<div class="marker-dot'+(selectedId===p.id?' selected':'')+'"></div>',iconSize:[19,19],iconAnchor:[9.5,9.5]});
      const marker=L.marker(pointOf(feature),{icon,title:p.name,keyboard:true,alt:p.name,riseOnHover:true}).addTo(markerLayer);
      marker.bindPopup(habitatPopup(feature),{maxWidth:300,offset:[0,-7]});
      marker.bindTooltip(escapeHtml(p.name),{direction:'top',offset:[0,-11]});
      marker.on('click',()=>{ selectedId=p.id;renderList();marker.setIcon(L.divIcon({className:'habitat-marker',html:'<div class="marker-dot selected"></div>',iconSize:[19,19],iconAnchor:[9.5,9.5]})); });
      siteMarkers.set(p.id,marker);
    }
  }
}
function renderClosures(){
  closureLayer.clearLayers();
  if(!$('closureToggle').checked) return;
  L.geoJSON(visibleSites,{pane:'closurePane',style:{color:'#ae7126',weight:2.5,dashArray:'6 5',fillColor:'#e6af61',fillOpacity:.27},onEachFeature:(feature,layer)=>{
    layer.bindPopup(habitatPopup(feature));layer.bindTooltip(escapeHtml(feature.properties.name+' · proposed'),{sticky:true});
  }}).addTo(closureLayer);
}
function updateFilters(zoom=false) {
  visibleSites=filteredSites();
  if(selectedId&&!visibleSites.some(f=>f.properties.id===selectedId)){selectedId=null;map.closePopup();}
  renderList();renderMarkers();renderClosures();
  if(zoom){
    let island=$('islandFilter').value;
    if($('searchInput').value.trim()&&visibleSites.length===1){
      map.setView(pointOf(visibleSites[0]),12);
    }else if($('searchInput').value.trim()&&visibleSites.length>1){
      map.fitBounds(L.latLngBounds(visibleSites.map(pointOf)).pad(.22),{maxZoom:12,padding:[35,35]});
    }else map.fitBounds(island==='all'?ALL_BOUNDS:ISLAND_BOUNDS[island],{padding:[35,35]});
  }
}
function selectSite(feature) {
  selectedId=feature.properties.id;
  // Make the selected habitat visible even if its marker layer was disabled.
  $('habitatToggle').checked=true;
  renderList();
  map.closePopup();
  map.setView(pointOf(feature),14,{animate:false});
  renderMarkers();
  const marker=siteMarkers.get(selectedId);
  if(marker)marker.openPopup();
  if(window.matchMedia('(max-width:720px)').matches)$('map').scrollIntoView({behavior:'smooth',block:'center'});
}
function toggleLayer(layer,checked) {
  if(!layer)return;
  if(checked)map.addLayer(layer);else map.removeLayer(layer);
}
function wireControls(){
  // Explicit event listeners implementing the assignment's click/interaction requirements.
  $('islandFilter').addEventListener('change',()=>updateFilters(true));
  $('searchInput').addEventListener('input',()=>updateFilters(false));
  $('searchInput').addEventListener('keydown',event=>{if(event.key==='Enter')updateFilters(true);});
  $('habitatToggle').addEventListener('change',()=>{map.closePopup();renderMarkers();});
  $('closureToggle').addEventListener('change',renderClosures);
  $('districtToggle').addEventListener('change',event=>toggleLayer(districtLayer,event.target.checked));
  $('managedToggle').addEventListener('change',event=>{toggleLayer(managedLayer,event.target.checked);});
  $('basemap').addEventListener('change',event=>setBasemap(event.target.value));
  $('resetMap').addEventListener('click',()=>{
    selectedId=null;map.closePopup();$('islandFilter').value='all';$('searchInput').value='';updateFilters(true);
  });
  $('infoButton').addEventListener('click',()=>$('infoDialog').showModal());
  $('closeInfo').addEventListener('click',()=>$('infoDialog').close());
  $('infoDialog').addEventListener('click',event=>{if(event.target===$('infoDialog'))$('infoDialog').close();});
}
async function main(){
  try{
    createMap();
    const [habitatData,stateData,coastData]=await Promise.all([
      loadDataset('dolphin-habitats'),loadDataset('marine-managed-areas'),loadDataset('coastline').catch(()=>null)
    ]);
    habitats=habitatData.features;managedAreas=stateData;coast=coastData;
    if(coast){
      outlineLayer=L.geoJSON(coast,{pane:'outlinePane',interactive:false,style:{color:'#719b8d',weight:1.5,fillColor:'#ebefe2',fillOpacity:1}}).addTo(map);
      // Island names remain legible when external tiles cannot be loaded.
      const islands=[['Kauaʻi',22.04,-159.52],['Niʻihau',21.80,-160.18],['Oʻahu',21.48,-157.98],['Molokaʻi',21.14,-157.06],['Lānaʻi',20.82,-156.95],['Maui',20.83,-156.32],['Kahoʻolawe',20.48,-156.75],['Hawaiʻi',19.65,-155.55]];
      for(const [name,lat,lng] of islands){
        L.marker([lat,lng],{interactive:false,keyboard:false,pane:'outlineLabelPane',icon:L.divIcon({className:'outline-label',html:escapeHtml(name),iconSize:[80,18],iconAnchor:[40,9]})}).addTo(outlineLayer);
      }
    }
    buildStateLayers();
    $('siteCount').textContent=habitats.length;$('islandCount').textContent=new Set(habitats.map(f=>f.properties.island)).size;
    $('dataStatus').textContent=habitats.length+' habitats · '+stateData.features.length+' managed-area records loaded';
    updateFilters(false);wireControls();
  }catch(error){
    console.error(error);
    $('dataStatus').textContent='GIS data could not load.';
    $('siteList').textContent='Unable to load data. Check that the data folder is present.';
    notice('GIS data could not load. Use a local web server or verify the bundled data files.');
    // Keep the documentation available if a dataset fails to load.
    $('infoButton').addEventListener('click',()=>$('infoDialog').showModal());
    $('closeInfo').addEventListener('click',()=>$('infoDialog').close());
  }
}
main();
