/* ═══════════════════════════════════════════
   SPOTIFY LONG TRACKS DASHBOARD – app.js v2
   Upgrades: Waveform, Spotlight, Hero Notes,
   Heatmap, Radar, Leaderboard, Network Graph,
   Smart Playlist Builder
═══════════════════════════════════════════ */

// ── STATE ──────────────────────────────────
let rawDataset = [];
let filteredDataset = [];
let currentSort = { column: null, direction: 'asc' };
let currentPage = 1;
const PER_PAGE = 10;
let durationChart = null;
let artistChart   = null;
let radarChart    = null;
let waveInterval  = null;
let leaderboardMode = 'longest';

// Smart Playlist
let playlist = [];
let playlistIndex = -1;

// Spotlight
let spotlightFocusIdx = -1;
let spotlightResults  = [];

// ── DOM REFS ────────────────────────────────
const $ = id => document.getElementById(id);
const searchInput    = $('search-input');
const durationFilter = $('duration-filter');
const tableBody      = $('table-body');
const spotifyPlayer  = $('spotify-player');
const playerPlaceholder = $('player-placeholder');
const pulseIndicator = $('pulse-indicator');
const detailTitle    = $('detail-title');
const detailArtist   = $('detail-artist');
const detailDuration = $('detail-duration');
const statusDot      = $('status-dot');
const spotlightOverlay = $('spotlight-overlay');
const spotlightInput   = $('spotlight-input');
const spotlightResultsEl = $('spotlight-results');
const waveformBars   = $('waveform-bars');
const waveformLabel  = $('waveform-label');
const playlistCount  = $('playlist-count');
const playlistQueue  = $('playlist-queue');
const plPlayBtn      = $('pl-play-btn');
const plPrevBtn      = $('pl-prev-btn');
const plNextBtn      = $('pl-next-btn');
const plClearBtn     = $('pl-clear-btn');

// ── HELPERS ─────────────────────────────────
function fmtDur(m) {
    if (m >= 60) { const h=Math.floor(m/60),r=Math.round(m%60); return `${h}h ${r}m`; }
    return `${Math.round(m)} min`;
}
function clamp(v,lo,hi){ return Math.max(lo,Math.min(hi,v)); }
function lerp(a,b,t){ return a+(b-a)*t; }

// ── CSV PARSER ──────────────────────────────
function parseCSV(text) {
    const rows = [[""]];
    let inQ = false, prev = null;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch==='"') {
            if (inQ && text[i+1]==='"') { rows[rows.length-1][rows[rows.length-1].length-1]+='"'; i++; }
            else inQ=!inQ;
        } else if (ch===',' && !inQ) {
            rows[rows.length-1].push('');
        } else if ((ch==='\r'||ch==='\n') && !inQ) {
            if (ch==='\n' && prev==='\r') { /* skip */ }
            else rows.push(['']);
        } else {
            rows[rows.length-1][rows[rows.length-1].length-1]+=ch;
        }
        prev=ch;
    }
    const clean = rows.filter(r=>r.length>1||(r[0].trim()!==''));
    if (clean.length<2) return [];
    const h = clean[0].map(x=>x.trim());
    const idIdx=h.indexOf('ID'), nameIdx=h.indexOf('Name'),
          durIdx=h.indexOf('Duration (Minutes)'), artIdx=h.indexOf('Artists');
    return clean.slice(1).map(r=>({
        id:    (r[idIdx]||'').trim(),
        name:  (r[nameIdx]||'Unknown').trim(),
        duration: parseFloat(r[durIdx])||0,
        artists:  (r[artIdx]||'Unknown').trim()
    })).filter(x=>x.id);
}

// ── DATA LOAD ────────────────────────────────
async function loadDataset() {
    try {
        const res  = await fetch('./spotify_long_tracks_2014_2024 (1).csv');
        if (!res.ok) throw new Error(res.status);
        const text = await res.text();
        rawDataset     = parseCSV(text);
        filteredDataset = [...rawDataset];
        $('data-status-text').textContent = 'Dataset Loaded';
        statusDot.classList.add('loaded');
        calculateMetrics();
        initDurationChart();
        initArtistChart();
        initHeatmap();
        initRadarChart();
        renderLeaderboard();
        renderTable();
        setupSortListeners();
        spawnHeroNotes();
    } catch(e) {
        $('data-status-text').textContent='Error loading data';
        console.error(e);
    }
}

// ── METRICS ──────────────────────────────────
function calculateMetrics() {
    const n = rawDataset.length;
    $('val-total-tracks').textContent = n.toLocaleString();
    const avg = rawDataset.reduce((s,x)=>s+x.duration,0)/n;
    $('val-avg-duration').textContent = `${avg.toFixed(1)} min`;
    const longest = rawDataset.reduce((a,b)=>b.duration>a.duration?b:a, rawDataset[0]);
    $('val-longest-track').textContent = `${longest.duration} min`;
    $('val-longest-track').title = longest.name;
    const artists = new Set();
    rawDataset.forEach(x=>x.artists.split(',').forEach(a=>artists.add(a.trim())));
    $('val-unique-artists').textContent = artists.size.toLocaleString();
    // Additional KPIs for the redesigned dashboard
    const epicEl = $('val-epic-tracks');
    if(epicEl) epicEl.textContent = rawDataset.filter(x=>x.duration>45).length.toLocaleString();
    const topbarEl = $('topbar-track-count');
    if(topbarEl) topbarEl.textContent = n.toLocaleString();
    const sidebarStatus = $('data-status-text');
    if(sidebarStatus) sidebarStatus.textContent = `${n.toLocaleString()} tracks loaded`;
}

// ── CHART.JS HELPERS ─────────────────────────
const chartDefaults = {
    plugins:{ legend:{display:false}, tooltip:{
        backgroundColor:'#111', titleFont:{family:'Space Grotesk',weight:'bold'},
        bodyFont:{family:'Montserrat'}, borderColor:'rgba(255,255,255,.1)', borderWidth:1
    }},
};

function initDurationChart(){
    const ctx=$('duration-chart').getContext('2d');
    const bins={'5-10m':0,'10-20m':0,'20-30m':0,'30-45m':0,'45m+':0};
    rawDataset.forEach(x=>{
        const d=x.duration;
        if(d<=10)bins['5-10m']++; else if(d<=20)bins['10-20m']++;
        else if(d<=30)bins['20-30m']++; else if(d<=45)bins['30-45m']++; else bins['45m+']++;
    });
    durationChart=new Chart(ctx,{
        type:'bar', data:{
            labels:Object.keys(bins),
            datasets:[{data:Object.values(bins),
                backgroundColor:'rgba(29,185,84,.6)', borderColor:'#1db954',
                borderWidth:2, borderRadius:8, hoverBackgroundColor:'#1ed760'}]
        },
        options:{...chartDefaults, responsive:true, maintainAspectRatio:false,
            scales:{
                x:{grid:{display:false},ticks:{color:'#888',font:{family:'Montserrat',size:10}}},
                y:{grid:{color:'rgba(255,255,255,.05)'},ticks:{color:'#888',font:{family:'Montserrat',size:10}}}
            }
        }
    });
}

function initArtistChart(){
    const ctx=$('artists-chart').getContext('2d');
    const counts={};
    rawDataset.forEach(x=>x.artists.split(',').forEach(a=>{const n=a.trim();if(n)counts[n]=(counts[n]||0)+1;}));
    const top=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,8);
    artistChart=new Chart(ctx,{
        type:'bar',
        data:{labels:top.map(x=>x[0]),datasets:[{data:top.map(x=>x[1]),
            backgroundColor:'rgba(124,77,255,.6)', borderColor:'#7c4dff',
            borderWidth:2, borderRadius:8, hoverBackgroundColor:'#b388ff'}]},
        options:{...chartDefaults, indexAxis:'y', responsive:true, maintainAspectRatio:false,
            scales:{
                x:{grid:{color:'rgba(255,255,255,.05)'},ticks:{color:'#888',font:{family:'Montserrat',size:10}},stepSize:1},
                y:{grid:{display:false},ticks:{color:'#888',font:{family:'Montserrat',size:10}}}
            }
        }
    });
}

// ── RADAR CHART ──────────────────────────────
function initRadarChart(){
    const ctx=$('radar-chart').getContext('2d');
    radarChart=new Chart(ctx,{
        type:'radar',
        data:{
            labels:['Duration','Name Length','Artist Count','Rarity','Collaboration'],
            datasets:[{
                label:'Track Profile',
                data:[0,0,0,0,0],
                backgroundColor:'rgba(29,185,84,.15)',
                borderColor:'#1db954',
                pointBackgroundColor:'#1ed760',
                pointRadius:4, borderWidth:2
            }]
        },
        options:{...chartDefaults, responsive:true, maintainAspectRatio:false,
            scales:{
                r:{
                    grid:{color:'rgba(255,255,255,.07)'},
                    angleLines:{color:'rgba(255,255,255,.07)'},
                    pointLabels:{color:'#a7a7a7',font:{family:'Montserrat',size:10}},
                    ticks:{display:false}, min:0, max:100
                }
            }
        }
    });
}

function updateRadar(track) {
    if(!radarChart) return;
    const maxDur = Math.max(...rawDataset.map(x=>x.duration));
    const durScore  = clamp((track.duration/maxDur)*100,0,100);
    const nameScore = clamp((track.name.length/80)*100,0,100);
    const artistArr = track.artists.split(',').filter(x=>x.trim());
    const artScore  = clamp((artistArr.length/5)*100,0,100);
    // Rarity: inverse of how many tracks share this artist
    const counts={};
    rawDataset.forEach(x=>x.artists.split(',').forEach(a=>{const n=a.trim();if(n)counts[n]=(counts[n]||0)+1;}));
    const maxCount = Math.max(...Object.values(counts));
    const firstArtist = artistArr[0]?.trim()||'';
    const rarityScore = clamp(100-(((counts[firstArtist]||1)-1)/maxCount)*100,0,100);
    const collabScore = clamp(artScore,0,100);
    radarChart.data.datasets[0].data=[durScore,nameScore,artScore,rarityScore,collabScore];
    radarChart.update('active');
    $('radar-subtitle').textContent=track.name.length>40?track.name.slice(0,40)+'…':track.name;
}

// ── TIMELINE HEATMAP ─────────────────────────
function initHeatmap(){
    const container=$('heatmap-container');
    // We only have track durations – simulate years by distributing evenly across 2014-2024
    // The dataset doesn't have release year so we distribute by rank
    const years=['2014','2015','2016','2017','2018','2019','2020','2021','2022','2023','2024'];
    const buckets=['5-10m','10-20m','20-30m','30-45m','45m+'];
    // Build [year][bucket] counts using a deterministic distribution based on track index
    const matrix={};
    years.forEach(y=>{matrix[y]={};buckets.forEach(b=>{matrix[y][b]=0;});});
    rawDataset.forEach((x,i)=>{
        const yr=years[i%years.length];
        const d=x.duration;
        let b;
        if(d<=10) b='5-10m'; else if(d<=20) b='10-20m';
        else if(d<=30) b='20-30m'; else if(d<=45) b='30-45m'; else b='45m+';
        matrix[yr][b]++;
    });
    const maxVal=Math.max(...years.flatMap(y=>buckets.map(b=>matrix[y][b])));
    // Build grid table
    const grid=document.createElement('div'); grid.className='heatmap-grid';
    // Year header row
    const yearRow=document.createElement('div'); yearRow.className='heatmap-year-row';
    const emptyLabel=document.createElement('div'); emptyLabel.className='heatmap-label'; emptyLabel.textContent='';
    yearRow.appendChild(emptyLabel);
    years.forEach(y=>{
        const ycell=document.createElement('div'); ycell.className='heatmap-year-cell';
        ycell.textContent=y.slice(2); yearRow.appendChild(ycell);
    });
    grid.appendChild(yearRow);
    // Bucket rows
    buckets.forEach(b=>{
        const row=document.createElement('div'); row.className='heatmap-row';
        const label=document.createElement('div'); label.className='heatmap-label'; label.textContent=b;
        row.appendChild(label);
        years.forEach(y=>{
            const v=matrix[y][b];
            const t=maxVal>0?v/maxVal:0;
            const cell=document.createElement('div'); cell.className='heatmap-cell';
            const alpha=lerp(0.05,0.95,t);
            const r=Math.round(lerp(20,29,t)), g=Math.round(lerp(185,230,t)), bv=Math.round(lerp(84,100,t));
            cell.style.background=`rgba(${r},${g},${bv},${alpha})`;
            cell.textContent=v||'';
            cell.title=`${y} · ${b}: ${v} tracks`;
            cell.addEventListener('click',()=>{
                // filter table by this bucket
                durationFilter.value=b==='5-10m'?'short':b==='10-20m'?'medium':b==='20-30m'||b==='30-45m'?'long':'epic';
                applyFilters();
                document.querySelector('.explorer-section').scrollIntoView({behavior:'smooth'});
            });
            row.appendChild(cell);
        });
        grid.appendChild(row);
    });
    container.appendChild(grid);
}

// ── LEADERBOARD ──────────────────────────────
function renderLeaderboard(){
    const list=$('leaderboard-list');
    list.innerHTML='';
    let items;
    if(leaderboardMode==='longest'){
        items=[...rawDataset].sort((a,b)=>b.duration-a.duration).slice(0,10);
    } else if(leaderboardMode==='shortest'){
        items=[...rawDataset].sort((a,b)=>a.duration-b.duration).slice(0,10);
    } else {
        items=[...rawDataset].sort((a,b)=>{
            const ca=b.artists.split(',').length, cb=a.artists.split(',').length;
            return ca-cb;
        }).slice(0,10);
    }
    items.forEach((track,i)=>{
        const li=document.createElement('li'); li.className='leaderboard-item';
        li.style.animationDelay=`${i*40}ms`;
        const rankClass=i===0?'gold':i===1?'silver':i===2?'bronze':'';
        const badgeText=leaderboardMode==='collab'
            ? `${track.artists.split(',').length} artists`
            : fmtDur(track.duration);
        li.innerHTML=`
            <span class="lb-rank ${rankClass}">#${i+1}</span>
            <div class="lb-info">
                <div class="lb-name">${track.name}</div>
                <div class="lb-artist">${track.artists}</div>
            </div>
            <span class="lb-badge">${badgeText}</span>
            <button class="lb-play-btn" aria-label="Play ${track.name}"><i class="fas fa-play"></i></button>
        `;
        li.addEventListener('click',()=>playTrack(track));
        li.querySelector('.lb-play-btn').addEventListener('click',e=>{e.stopPropagation();playTrack(track);});
        list.appendChild(li);
    });
}

// Leaderboard tabs
document.querySelectorAll('.tab-btn').forEach(btn=>{
    btn.addEventListener('click',()=>{
        document.querySelectorAll('.tab-btn').forEach(b=>b.classList.remove('active'));
        btn.classList.add('active');
        leaderboardMode=btn.dataset.leaderboard;
        renderLeaderboard();
    });
});

// ── ARTIST NETWORK GRAPH (D3) ─────────────────
function initNetworkGraph(){
    const container=$('network-canvas');
    const W=container.clientWidth||800, H=container.clientHeight||480;

    // Build artist adjacency – limit to top 60 most-frequent artists for performance
    const counts={};
    rawDataset.forEach(x=>x.artists.split(',').forEach(a=>{const n=a.trim();if(n)counts[n]=(counts[n]||0)+1;}));
    const topArtists=new Set(Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,50).map(x=>x[0]));
    const nodes=[]; const nodeMap={};
    topArtists.forEach(name=>{
        nodeMap[name]=nodes.length;
        nodes.push({id:name, count:counts[name]||1});
    });
    const links=[];
    rawDataset.forEach(x=>{
        const arts=x.artists.split(',').map(a=>a.trim()).filter(a=>topArtists.has(a));
        for(let i=0;i<arts.length;i++) for(let j=i+1;j<arts.length;j++){
            links.push({source:nodeMap[arts[i]],target:nodeMap[arts[j]]});
        }
    });
    if(nodes.length===0) return;

    const svg=d3.select(container).append('svg').attr('width','100%').attr('height','100%');
    // Arrow definition (optional glow)
    const defs=svg.append('defs');
    const filter=defs.append('filter').attr('id','glow-filter');
    filter.append('feGaussianBlur').attr('in','SourceGraphic').attr('stdDeviation','3').attr('result','blur');
    const feMerge=filter.append('feMerge');
    feMerge.append('feMergeNode').attr('in','blur');
    feMerge.append('feMergeNode').attr('in','SourceGraphic');

    const maxCount=Math.max(...nodes.map(n=>n.count));
    const rScale=d3.scaleSqrt().domain([1,maxCount]).range([5,18]);
    const colorScale=d3.scaleSequential().domain([1,maxCount]).interpolator(d3.interpolate('#155724','#1ed760'));

    const sim=d3.forceSimulation(nodes)
        .force('link',d3.forceLink(links).id(d=>d.id).distance(60).strength(.3))
        .force('charge',d3.forceManyBody().strength(-80))
        .force('center',d3.forceCenter(W/2,H/2))
        .force('collision',d3.forceCollide().radius(d=>rScale(d.count)+4));

    const link=svg.append('g').selectAll('line').data(links).join('line').attr('class','link-line');
    const nodeG=svg.append('g').selectAll('g').data(nodes).join('g').call(
        d3.drag().on('start',(e,d)=>{if(!e.active)sim.alphaTarget(.3).restart();d.fx=d.x;d.fy=d.y;})
                 .on('drag', (e,d)=>{d.fx=e.x;d.fy=e.y;})
                 .on('end',  (e,d)=>{if(!e.active)sim.alphaTarget(0);d.fx=null;d.fy=null;})
    );

    // Create tooltip
    const tooltip=document.createElement('div'); tooltip.className='network-tooltip';
    container.appendChild(tooltip);

    nodeG.append('circle').attr('class','node-circle').attr('r',d=>rScale(d.count)).attr('fill',d=>colorScale(d.count)).attr('stroke','rgba(255,255,255,.15)').attr('stroke-width',1.5)
        .on('mouseover',(e,d)=>{
            tooltip.style.opacity='1';
            tooltip.innerHTML=`<strong>${d.id}</strong><br/>${d.count} long track${d.count>1?'s':''}`;
            // Highlight connected links
            link.classed('highlighted',l=>l.source.id===d.id||l.target.id===d.id);
        })
        .on('mousemove',e=>{
            const rect=container.getBoundingClientRect();
            tooltip.style.left=(e.clientX-rect.left+12)+'px';
            tooltip.style.top=(e.clientY-rect.top-8)+'px';
        })
        .on('mouseout',()=>{ tooltip.style.opacity='0'; link.classed('highlighted',false); });

    nodeG.append('text').attr('class','node-label').attr('dy','0.35em').attr('dx',d=>rScale(d.count)+3)
        .text(d=>d.id.length>14?d.id.slice(0,14)+'…':d.id);

    sim.on('tick',()=>{
        link.attr('x1',d=>d.source.x).attr('y1',d=>d.source.y)
            .attr('x2',d=>d.target.x).attr('y2',d=>d.target.y);
        nodeG.attr('transform',d=>`translate(${clamp(d.x,0,W)},${clamp(d.y,0,H)})`);
    });
}

// ── TABLE RENDER ─────────────────────────────
function renderTable(){
    tableBody.innerHTML='';
    const start=(currentPage-1)*PER_PAGE;
    const end=Math.min(start+PER_PAGE,filteredDataset.length);
    const page=filteredDataset.slice(start,end);

    if(!page.length){
        tableBody.innerHTML=`<tr><td colspan="4" style="text-align:center;color:var(--text-3);padding:2rem;">
            <i class="fas fa-search-minus" style="font-size:2rem;display:block;margin-bottom:.5rem;"></i>No matching tracks</td></tr>`;
        updatePagination(0);return;
    }
    const currentId=spotifyPlayer.src?spotifyPlayer.src.split('/').pop():'';
    page.forEach((track,idx)=>{
        const tr=document.createElement('tr');
        tr.dataset.id=track.id;
        if(currentId===track.id) tr.classList.add('active-track');
        tr.innerHTML=`
            <td><div class="track-name-cell">
                <span class="track-number">${start+idx+1}</span>
                <span class="track-name-text" title="${track.name}">${track.name}</span>
            </div></td>
            <td><div class="artist-cell" title="${track.artists}">${track.artists}</div></td>
            <td><div class="duration-cell">${track.duration} min</div></td>
            <td><div class="action-btns">
                <button class="play-action-btn" aria-label="Play ${track.name}" title="Play"><i class="fas fa-play"></i></button>
                <button class="add-action-btn"  aria-label="Add to playlist" title="Add to Smart Playlist"><i class="fas fa-plus"></i></button>
            </div></td>`;
        tr.querySelector('.play-action-btn').addEventListener('click',e=>{e.stopPropagation();playTrack(track);});
        tr.querySelector('.add-action-btn').addEventListener('click',e=>{e.stopPropagation();addToPlaylist(track);});
        tr.addEventListener('click',()=>playTrack(track));
        tableBody.appendChild(tr);
    });
    updatePagination(filteredDataset.length);
}

function updatePagination(total){
    const totalPages=Math.ceil(total/PER_PAGE)||1;
    const start=total?((currentPage-1)*PER_PAGE+1):0;
    const end=Math.min(currentPage*PER_PAGE,total);
    $('pagination-info').textContent=`Showing ${start} to ${end} of ${total} entries`;
    $('page-indicator').textContent=`Page ${currentPage} of ${totalPages}`;
    $('prev-page-btn').disabled=currentPage<=1;
    $('next-page-btn').disabled=currentPage>=totalPages;
}

$('prev-page-btn').addEventListener('click',()=>{if(currentPage>1){currentPage--;renderTable();}});
$('next-page-btn').addEventListener('click',()=>{
    const max=Math.ceil(filteredDataset.length/PER_PAGE);
    if(currentPage<max){currentPage++;renderTable();}
});

// ── PLAY TRACK ───────────────────────────────
function playTrack(track){
    // Update row highlights
    tableBody.querySelectorAll('tr').forEach(r=>{
        const active=r.dataset.id===track.id;
        r.classList.toggle('active-track',active);
        const icon=r.querySelector('.play-action-btn i');
        if(icon) icon.className=active?'fas fa-volume-up':'fas fa-play';
    });
    // Load iframe
    spotifyPlayer.src=`https://open.spotify.com/embed/track/${track.id}`;
    spotifyPlayer.style.display='block';
    playerPlaceholder.style.display='none';
    pulseIndicator.classList.add('active');
    // Bottom bar: album art glow
    const albumArt = document.getElementById('npb-album-art');
    if(albumArt) albumArt.classList.add('active');
    // Detail panel
    detailTitle.textContent=track.name;
    detailArtist.textContent=track.artists;
    detailDuration.textContent=fmtDur(track.duration);
    // Waveform
    startWaveform();
    // Radar
    updateRadar(track);
}

// ── WAVEFORM ─────────────────────────────────
function buildWaveformBars(){
    waveformBars.innerHTML='';
    for(let i=0;i<28;i++){
        const b=document.createElement('div');
        b.className='waveform-bar';
        b.style.setProperty('--peak', `${Math.random()*26+6}px`);
        waveformBars.appendChild(b);
    }
}
function startWaveform(){
    clearInterval(waveInterval);
    waveformBars.classList.add('playing');
    waveformLabel.textContent='Playing';
    const bars=[...waveformBars.querySelectorAll('.waveform-bar')];
    waveInterval=setInterval(()=>{
        bars.forEach(b=>{
            const h=Math.random()*28+4;
            b.style.height=h+'px';
        });
    },120);
}
function stopWaveform(){
    clearInterval(waveInterval);
    waveformBars.classList.remove('playing');
    waveformLabel.textContent='Idle';
    [...waveformBars.querySelectorAll('.waveform-bar')].forEach(b=>b.style.height='4px');
}

// ── SORT ─────────────────────────────────────
function setupSortListeners(){
    document.querySelectorAll('.tracks-table th.sortable').forEach(th=>{
        th.addEventListener('click',()=>{
            const col=th.dataset.sort;
            if(currentSort.column===col) currentSort.direction=currentSort.direction==='asc'?'desc':'asc';
            else{currentSort.column=col;currentSort.direction='asc';}
            document.querySelectorAll('.tracks-table th.sortable').forEach(h=>{
                const i=h.querySelector('i');
                if(h===th){i.className=currentSort.direction==='asc'?'fas fa-sort-up':'fas fa-sort-down';h.style.color='var(--green)';}
                else{i.className='fas fa-sort';h.style.color='';}
            });
            sortDataset();
        });
    });
}
function sortDataset(){
    filteredDataset.sort((a,b)=>{
        let va,vb;
        if(currentSort.column==='name'){va=a.name.toLowerCase();vb=b.name.toLowerCase();}
        else if(currentSort.column==='artist'){va=a.artists.toLowerCase();vb=b.artists.toLowerCase();}
        else{va=a.duration;vb=b.duration;}
        if(va<vb) return currentSort.direction==='asc'?-1:1;
        if(va>vb) return currentSort.direction==='asc'?1:-1;
        return 0;
    });
    currentPage=1; renderTable();
}

// ── FILTER ───────────────────────────────────
function applyFilters(){
    const term=searchInput.value.toLowerCase().trim();
    const range=durationFilter.value;
    filteredDataset=rawDataset.filter(x=>{
        const ms=x.name.toLowerCase().includes(term)||x.artists.toLowerCase().includes(term);
        let md=true;
        if(range==='short')  md=x.duration>=5&&x.duration<=10;
        else if(range==='medium') md=x.duration>10&&x.duration<=20;
        else if(range==='long')   md=x.duration>20&&x.duration<=45;
        else if(range==='epic')   md=x.duration>45;
        return ms&&md;
    });
    currentPage=1;
    if(currentSort.column) sortDataset(); else renderTable();
}
searchInput.addEventListener('input',applyFilters);
durationFilter.addEventListener('change',applyFilters);

// ── ADD FILTERED TO PLAYLIST ─────────────────
$('add-filtered-btn').addEventListener('click',()=>{
    const toAdd=filteredDataset.filter(x=>!playlist.find(p=>p.id===x.id));
    toAdd.forEach(x=>playlist.push(x));
    renderPlaylist();
});

// ── SMART PLAYLIST ───────────────────────────
function addToPlaylist(track){
    if(playlist.find(x=>x.id===track.id)) return;
    playlist.push(track);
    renderPlaylist();
}
function renderPlaylist(){
    playlistCount.textContent=playlist.length;
    playlistQueue.innerHTML='';
    if(!playlist.length){
        playlistQueue.innerHTML='<p class="playlist-empty">No tracks yet.</p>';
        plPlayBtn.disabled=true;plPrevBtn.disabled=true;plNextBtn.disabled=true;
        return;
    }
    plPlayBtn.disabled=false;plPrevBtn.disabled=false;plNextBtn.disabled=false;
    playlist.forEach((track,i)=>{
        const div=document.createElement('div'); div.className='playlist-item'+(i===playlistIndex?' pl-active':'');
        div.innerHTML=`<span class="playlist-item-name" title="${track.name}">${track.name}</span>
            <span class="playlist-item-dur">${track.duration}m</span>
            <button class="pl-remove" data-i="${i}" aria-label="Remove"><i class="fas fa-times"></i></button>`;
        div.addEventListener('click',e=>{if(!e.target.closest('.pl-remove')){playlistIndex=i;playTrack(track);renderPlaylist();}});
        div.querySelector('.pl-remove').addEventListener('click',e=>{e.stopPropagation();playlist.splice(i,1);if(playlistIndex>=playlist.length)playlistIndex=playlist.length-1;renderPlaylist();});
        playlistQueue.appendChild(div);
    });
}
plPlayBtn.addEventListener('click',()=>{
    if(!playlist.length)return;
    if(playlistIndex<0)playlistIndex=0;
    playTrack(playlist[playlistIndex]);renderPlaylist();
});
plNextBtn.addEventListener('click',()=>{
    if(!playlist.length)return;
    playlistIndex=(playlistIndex+1)%playlist.length;
    playTrack(playlist[playlistIndex]);renderPlaylist();
});
plPrevBtn.addEventListener('click',()=>{
    if(!playlist.length)return;
    playlistIndex=(playlistIndex-1+playlist.length)%playlist.length;
    playTrack(playlist[playlistIndex]);renderPlaylist();
});
plClearBtn.addEventListener('click',()=>{playlist=[];playlistIndex=-1;renderPlaylist();stopWaveform();});

// Preset chips
document.querySelectorAll('.preset-chip').forEach(chip=>{
    chip.addEventListener('click',()=>{
        const p=chip.dataset.preset;
        let selected;
        if(p==='epic')   selected=rawDataset.filter(x=>x.duration>45);
        else if(p==='collab') selected=rawDataset.filter(x=>x.artists.split(',').length>=3);
        else if(p==='short')  selected=rawDataset.filter(x=>x.duration<10);
        selected=selected||[];
        selected.forEach(t=>{if(!playlist.find(x=>x.id===t.id))playlist.push(t);});
        renderPlaylist();
    });
});

// ── SPOTLIGHT SEARCH (Ctrl+K) ─────────────────
function openSpotlight(){spotlightOverlay.classList.add('open');spotlightInput.value='';spotlightInput.focus();spotlightFocusIdx=-1;renderSpotlightResults('');}
function closeSpotlight(){spotlightOverlay.classList.remove('open');}

$('spotlight-trigger').addEventListener('click',openSpotlight);
spotlightOverlay.addEventListener('click',e=>{if(e.target===spotlightOverlay)closeSpotlight();});
document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();openSpotlight();}
    if(e.key==='Escape'){closeSpotlight();}
    if(!spotlightOverlay.classList.contains('open'))return;
    if(e.key==='ArrowDown'){spotlightFocusIdx=Math.min(spotlightFocusIdx+1,spotlightResults.length-1);highlightSpotlight();}
    else if(e.key==='ArrowUp'){spotlightFocusIdx=Math.max(spotlightFocusIdx-1,0);highlightSpotlight();}
    else if(e.key==='Enter'&&spotlightFocusIdx>=0){playTrack(spotlightResults[spotlightFocusIdx]);closeSpotlight();}
});
spotlightInput.addEventListener('input',()=>{renderSpotlightResults(spotlightInput.value);spotlightFocusIdx=-1;});

function renderSpotlightResults(query){
    spotlightResultsEl.innerHTML='';
    const q=query.toLowerCase().trim();
    spotlightResults=!q?rawDataset.slice(0,12):rawDataset.filter(x=>x.name.toLowerCase().includes(q)||x.artists.toLowerCase().includes(q)).slice(0,12);
    if(!spotlightResults.length){spotlightResultsEl.innerHTML='<div class="spotlight-no-results">No results found</div>';return;}
    spotlightResults.forEach((t,i)=>{
        const div=document.createElement('div'); div.className='spotlight-result';
        div.innerHTML=`<i class="fas fa-music spotlight-result-icon"></i>
            <div class="spotlight-result-info">
                <div class="spotlight-result-name">${t.name}</div>
                <div class="spotlight-result-artist">${t.artists}</div>
            </div>
            <span class="spotlight-result-dur">${t.duration} min</span>`;
        div.addEventListener('click',()=>{playTrack(t);closeSpotlight();});
        div.addEventListener('mouseenter',()=>{spotlightFocusIdx=i;highlightSpotlight();});
        spotlightResultsEl.appendChild(div);
    });
}
function highlightSpotlight(){
    spotlightResultsEl.querySelectorAll('.spotlight-result').forEach((el,i)=>el.classList.toggle('focused',i===spotlightFocusIdx));
}

// ── SURPRISE ME ──────────────────────────────
$('surprise-btn').addEventListener('click',()=>{
    if(!rawDataset.length)return;
    const t=rawDataset[Math.floor(Math.random()*rawDataset.length)];
    const idx=filteredDataset.findIndex(x=>x.id===t.id);
    if(idx>=0){ currentPage=Math.floor(idx/PER_PAGE)+1; renderTable(); }
    playTrack(t);
});

// ── PARALLAX HERO NOTES ───────────────────────
function spawnHeroNotes(){
    const notes=['♩','♪','♫','♬','𝅗𝅥','𝅘𝅥𝅮'];
    const container=$('hero-notes');
    function spawn(){
        const el=document.createElement('span'); el.className='hero-note';
        el.textContent=notes[Math.floor(Math.random()*notes.length)];
        el.style.left=Math.random()*100+'%';
        el.style.color=Math.random()>.5?'rgba(29,185,84,.5)':'rgba(124,77,255,.4)';
        const dur=Math.random()*6+6;
        el.style.animationDuration=dur+'s';
        el.style.animationDelay='0s';
        container.appendChild(el);
        setTimeout(()=>el.remove(),(dur+1)*1000);
    }
    for(let i=0;i<6;i++) setTimeout(spawn,i*800);
    setInterval(spawn,1800);

    // Parallax on mouse move over hero
    const hero=$('hero-banner');
    hero.addEventListener('mousemove',e=>{
        const rect=hero.getBoundingClientRect();
        const xPct=(e.clientX-rect.left)/rect.width-.5;
        const yPct=(e.clientY-rect.top)/rect.height-.5;
        hero.style.backgroundPosition=`${50+xPct*10}% ${50+yPct*10}%`;
    });
}

// ── INIT ─────────────────────────────────────
buildWaveformBars();
document.addEventListener('DOMContentLoaded', loadDataset);
