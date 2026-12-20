/* Ritjes: zakelijke ritten, alleen lokaal opgeslagen. */
(function () {
  'use strict';

  var VER = '1.5.0';
  var KEY = 'ritjes.v1';
  var AKEY = 'ritjes.actief';
  var $ = function (id) { return document.getElementById(id); };
  var view = $('view'), sheet = $('sheet');

  var S = load();
  var tab = 'ritten';
  var repMonth = ym(new Date());
  var active = loadActive();
  var watchId = null, wakeLock = null, tick = null;
  var pending = [];

  /* ---------- opslag ---------- */
  function load() {
    var d = {};
    try { d = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
    d.places = d.places || [];
    d.rides = d.rides || [];
    d.settings = d.settings || {};
    return d;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Opslaan lukt niet (geheugen vol?)'); } }
  function loadActive() { try { return JSON.parse(localStorage.getItem(AKEY)); } catch (e) { return null; } }
  function saveActive() { if (active) localStorage.setItem(AKEY, JSON.stringify(active)); else localStorage.removeItem(AKEY); }

  /* ---------- hulpjes ---------- */
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function ym(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function r1(n) { return Math.round(n * 10) / 10; }
  function fmt(n) { return (Math.round(n * 10) / 10).toFixed(1).replace('.', ','); }
  function num(s) { var n = parseFloat(String(s).replace(',', '.')); return isFinite(n) ? n : 0; }
  function place(id) { return S.places.filter(function (p) { return p.id === id; })[0]; }
  function toast(t) {
    var el = $('toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 2800);
  }
  function monthName(k) {
    var p = k.split('-');
    return new Date(+p[0], +p[1] - 1, 1).toLocaleDateString('nl-NL', { month: 'long', year: 'numeric' });
  }
  function dayName(s) {
    var p = s.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function hav(a, b) {
    var R = 6371000, t = Math.PI / 180;
    var dLa = (b.lat - a.lat) * t, dLo = (b.lon - a.lon) * t;
    var x = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  /* ---------- adressen en routes (OpenStreetMap, alleen als jij erom vraagt) ---------- */
  function geocode(q) {
    var url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=nl,be,de&q=' + encodeURIComponent(q);
    return fetch(url, { headers: { 'Accept-Language': 'nl' } }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.length) throw new Error('Adres niet gevonden');
      return { lat: +j[0].lat, lon: +j[0].lon, name: j[0].display_name };
    });
  }
  function reverse(c) {
    var url = 'https://nominatim.openstreetmap.org/reverse?format=json&zoom=18&lat=' + c.lat + '&lon=' + c.lon;
    return fetch(url, { headers: { 'Accept-Language': 'nl' } }).then(function (r) { return r.json(); }).then(function (j) {
      var a = j.address || {};
      var street = a.road ? a.road + (a.house_number ? ' ' + a.house_number : '') : '';
      var town = a.city || a.town || a.village || a.municipality || '';
      return (street + (street && town ? ', ' : '') + town) || 'Onbekende plek';
    });
  }
  /* geeft alle routes (snelste + alternatieven) terug: [{km, min}] */
  function routes(pts) {
    var url = 'https://router.project-osrm.org/route/v1/driving/' + pts.map(function (p) { return p.lon + ',' + p.lat; }).join(';') + '?overview=false&alternatives=true';
    return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.routes || !j.routes.length) throw new Error('Geen route gevonden');
      return j.routes.map(function (x) { return { km: x.distance / 1000, min: Math.round(x.duration / 60) }; });
    });
  }
  function routeKm(a, b) {
    var pts = Array.isArray(a) ? a : [a, b];
    var url = 'https://router.project-osrm.org/route/v1/driving/' + pts.map(function (p) { return p.lon + ',' + p.lat; }).join(';') + '?overview=false';
    return fetch(url).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.routes || !j.routes.length) throw new Error('Geen route gevonden');
      return j.routes[0].distance / 1000;
    });
  }
  function nearestPlace(c) {
    var best = null, bd = 150;
    S.places.forEach(function (p) {
      if (p.lat == null) return;
      var d = hav(c, p);
      if (d < bd) { bd = d; best = p; }
    });
    return best;
  }

  /* ---------- scherm ---------- */
  function render() {
    var btns = document.querySelectorAll('#tabs button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.tab === tab);
    $('title').textContent = { ritten: 'Ritjes', plekken: 'Vaste plekken', rapport: 'Maandrapport', meer: 'Meer' }[tab];
    if (tab === 'ritten') renderRitten();
    else if (tab === 'plekken') renderPlekken();
    else if (tab === 'rapport') renderRapport();
    else renderMeer();
  }

  function route(r) {
    return [r.from].concat((r.stops || []).map(function (x) { return x.name; }), [r.to]).map(esc).join(' → ');
  }
  function business(r) { return Math.max(0, r1(r.km - (r.deduct || 0) * (S.settings.commuteKm || 0))); }
  function privateKm(r) { return r1(r.km - business(r)); }

  function renderRitten() {
    var h = '';
    if (active) {
      h += '<button class="btn accent big" data-act="openActive">Rit loopt… tik om te bekijken</button>';
    } else {
      h += '<button class="btn accent big" data-act="start">Start rit</button>' +
        '<div class="row"><button class="btn ghost" data-act="achteraf">+ Rit achteraf invoeren</button></div>';
    }
    if (!S.settings.homeId) h += '<p class="hint warn">Tip: zet eerst bij <b>Plekken</b> je thuisadres en kantoor, en kies ze onder <b>Meer</b>. Dan rekent de app het woon-werkstuk zelf eraf.</p>';
    if (!S.rides.length) {
      h += '<div class="empty"><p class="big">Nog geen ritten.</p><p>Tik op <b>Start rit</b> zodra je gaat rijden, of voer een rit achteraf in.</p></div>';
    } else {
      var rides = S.rides.slice().sort(function (a, b) { return (b.date + (b.startTs || 0)).localeCompare(a.date + (a.startTs || 0)) || b.startTs - a.startTs; });
      var cur = '', tot = {};
      rides.forEach(function (r) { var k = r.date.slice(0, 7); tot[k] = (tot[k] || 0) + business(r); });
      rides.forEach(function (r) {
        var k = r.date.slice(0, 7);
        if (k !== cur) { cur = k; h += '<div class="month"><span>' + esc(monthName(k)) + '</span><span>' + fmt(tot[k]) + ' km zakelijk</span></div>'; }
        h += '<button class="ride" data-ride="' + r.id + '"><div class="l1"><span>' + route(r) + '</span><span>' + fmt(business(r)) + ' km</span></div>' +
          '<div class="l2">' + esc(dayName(r.date)) + (r.purpose ? ' · ' + esc(r.purpose) : '') + (r.desc ? ' · ' + esc(r.desc) : '') + (r.deduct ? ' · totaal ' + fmt(r.km) + ', privé ' + fmt(privateKm(r)) : '') + '</div></button>';
      });
    }
    view.innerHTML = h;
  }

  function renderPlekken() {
    var h = '<button class="btn" data-act="newPlace">+ Plek toevoegen</button>';
    if (!S.places.length) h += '<div class="empty"><p class="big">Nog geen plekken.</p><p>Voeg je thuisadres, kantoor en vaste klanten toe. Dan kies je ze later met één tik.</p></div>';
    S.places.forEach(function (p) {
      var tag = p.id === S.settings.homeId ? ' (thuis)' : p.id === S.settings.officeId ? ' (kantoor)' : '';
      h += '<button class="ride" data-place="' + p.id + '"><div class="l1"><span>' + esc(p.name) + esc(tag) + '</span></div><div class="l2">' + esc(p.addr) + (p.lat == null ? ' · locatie nog niet opgezocht' : '') + '</div></button>';
    });
    view.innerHTML = h;
  }

  function monthRides(k) {
    return S.rides.filter(function (r) { return r.date.slice(0, 7) === k; }).sort(function (a, b) { return a.date.localeCompare(b.date) || (a.startTs || 0) - (b.startTs || 0); });
  }

  function renderRapport() {
    var list = monthRides(repMonth), tk = 0, tp = 0, tb = 0, tc = 0;
    list.forEach(function (r) { tk += r.km; tp += privateKm(r); tb += business(r); tc += r.cost || 0; });
    var rate = S.settings.rate == null ? 0.23 : S.settings.rate, euro = function (n) { return '€ ' + (Math.round(n * 100) / 100).toFixed(2).replace('.', ','); };
    var s = S.settings;
    var h = '<div class="row noprint"><button class="btn ghost" data-act="prevM">‹ Vorige</button><button class="btn ghost" data-act="nextM">Volgende ›</button></div>' +
      '<h2 style="text-transform:capitalize;margin:6px 0">' + esc(monthName(repMonth)) + '</h2>' +
      '<p class="ph">Rittenregistratie' + (s.name ? ' · ' + esc(s.name) : '') + (s.plate ? ' · kenteken ' + esc(s.plate) : '') + '</p>';
    if (!list.length) {
      h += '<p class="muted">Geen ritten in deze maand.</p>';
    } else {
      h += '<div class="card"><div class="biz">' + fmt(tb) + ' km zakelijk</div><div class="muted">Totaal gereden ' + fmt(tk) + ' km, waarvan privé ' + fmt(tp) + ' km</div>' +
        '<div style="margin-top:8px"><b>Declaratie: ' + euro(tb * rate + tc) + '</b><div class="muted">' + fmt(tb) + ' km × ' + euro(rate) + ' = ' + euro(tb * rate) + (tc ? ' + kosten ' + euro(tc) : '') + '</div></div></div>' +
        '<table><thead><tr><th>Datum</th><th>Van → naar, doel</th><th class="n">Tot.</th><th class="n">Privé</th><th class="n">Zak.</th></tr></thead><tbody>';
      list.forEach(function (r) {
        h += '<tr><td>' + esc(r.date.slice(8) + '-' + r.date.slice(5, 7)) + '</td><td>' + route(r) + (r.purpose || r.desc ? '<br><span class="muted">' + esc([r.purpose, r.desc].filter(Boolean).join(' · ')) + '</span>' : '') + '</td>' +
          '<td class="n">' + fmt(r.km) + '</td><td class="n">' + fmt(privateKm(r)) + '</td><td class="n">' + fmt(business(r)) + '</td></tr>';
        if (r.cost) h += '<tr><td></td><td class="muted" colspan="4">Kosten: ' + euro(r.cost) + '</td></tr>';
      });
      h += '</tbody><tfoot><tr><td colspan="2">Totaal</td><td class="n">' + fmt(tk) + '</td><td class="n">' + fmt(tp) + '</td><td class="n">' + fmt(tb) + '</td></tr></tfoot></table>' +
        '<div class="row noprint" style="margin-top:20px"><button class="btn" data-act="csv">Bewaar als CSV</button><button class="btn" data-act="print">Print / PDF</button></div>' +
        '<p class="hint noprint">Print / PDF: kies in het menu dat opent <b>Deel</b>-knop en dan <b>Bewaar in Bestanden</b> voor een PDF.</p>';
    }
    view.innerHTML = h;
  }

  function renderMeer() {
    var s = S.settings;
    function opts(sel) {
      return '<option value="">(niet ingesteld)</option>' + S.places.map(function (p) { return '<option value="' + p.id + '"' + (p.id === sel ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('');
    }
    var h = '<div class="card"><b>Woon-werk (privé-aftrek)</b>' +
      '<label for="sHome">Thuis</label><select id="sHome">' + opts(s.homeId) + '</select>' +
      '<label for="sOff">Kantoor</label><select id="sOff">' + opts(s.officeId) + '</select>' +
      '<label for="sKm">Afstand woon-werk, enkele reis (km)</label><input id="sKm" inputmode="decimal" value="' + (s.commuteKm ? String(s.commuteKm).replace('.', ',') : '') + '" placeholder="bijv. 56">' +
      '<p class="muted" style="margin:8px 0 0">Gebruik de afstand die je kantoor hanteert (bijv. volgens ANWB). Handmatig invullen heeft voorrang.</p>' +
      '<button class="btn ghost small" id="calcCommute" style="margin-top:10px">Of bereken via OpenStreetMap</button></div>' +
      '<div class="card"><b>Vergoeding per km</b><label for="sRate">Bedrag in € per zakelijke km</label><input id="sRate" inputmode="decimal" value="' + String(s.rate == null ? 0.23 : s.rate).replace('.', ',') + '">' +
      '<p class="muted" style="margin:8px 0 0">Standaard €0,23 per km. Pas aan naar wat jouw werkgever vergoedt. Het rapport rekent hiermee je declaratiebedrag uit.</p></div>' +
      '<div class="card"><b>Rapportkop</b><label for="sName">Naam</label><input id="sName" value="' + esc(s.name || '') + '" autocomplete="off">' +
      '<label for="sPlate">Kenteken</label><input id="sPlate" value="' + esc(s.plate || '') + '" autocapitalize="characters" autocomplete="off"></div>' +
      '<div class="card"><b>Back-up</b><p class="muted">Alles staat alleen op deze telefoon. Maak regelmatig een back-up.</p>' +
      '<div class="row"><button class="btn ghost" data-act="export">Back-up maken</button><button class="btn ghost" data-act="import">Terugzetten</button></div>' +
      '<input type="file" id="file" accept="application/json,.json" hidden></div>' +
      '<div class="card"><b>Herinnering als je in de auto stapt</b><p class="muted">Een web-app kan niet vanzelf starten. Maar iPhone-Opdrachten kan je een melding geven zodra de telefoon met de auto verbindt (Bluetooth of CarPlay). Vraag Claude om de stappen.</p></div>' +
      '<p class="muted" style="text-align:center">Ritjes ' + VER + ' · afstanden via OpenStreetMap</p>';
    view.innerHTML = h;
    function upd() {
      s.homeId = $('sHome').value; s.officeId = $('sOff').value; s.name = $('sName').value.trim(); s.plate = $('sPlate').value.trim().toUpperCase(); save();
    }
    $('sKm').addEventListener('change', function () { var v = num($('sKm').value); s.commuteKm = v > 0 ? r1(v) : 0; save(); toast(v > 0 ? 'Woon-werk: ' + fmt(v) + ' km' : 'Afstand gewist'); });
    $('sRate').addEventListener('change', function () { s.rate = Math.max(0, num($('sRate').value)); save(); toast('Opgeslagen'); });
    ['sHome', 'sOff', 'sName', 'sPlate'].forEach(function (id) { $(id).addEventListener('change', upd); });
    $('calcCommute').onclick = function () {
      upd();
      var a = place(s.homeId), b = place(s.officeId);
      if (!a || !b) return toast('Kies eerst thuis en kantoor');
      var btn = $('calcCommute'); btn.textContent = 'Bezig…';
      ensureCoords(a).then(function () { return ensureCoords(b); }).then(function () { return routeKm(a, b); }).then(function (km) {
        s.commuteKm = r1(km); save(); renderMeer(); toast('Thuis–kantoor: ' + fmt(km) + ' km');
      }).catch(function (e) { btn.textContent = 'Of bereken via OpenStreetMap'; toast('Mislukt: ' + e.message); });
    };
    $('file').onchange = function () {
      var f = this.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        try {
          var d = JSON.parse(rd.result);
          if (!d.rides || !d.places) throw 0;
          if (!confirm('Dit vervangt alles in de app door de back-up. Doorgaan?')) return;
          S = d; S.settings = S.settings || {}; save(); render(); toast('Teruggezet');
        } catch (e) { toast('Dit is geen geldige back-up'); }
      };
      rd.readAsText(f);
    };
  }

  function ensureCoords(p) {
    if (p.lat != null) return Promise.resolve(p);
    return geocode(p.addr).then(function (g) { p.lat = g.lat; p.lon = g.lon; p.found = g.name; save(); return p; });
  }

  /* ---------- sheets ---------- */
  function openSheet(title, body, leftBtn) {
    sheet.innerHTML = '<div class="sheetTop"><button data-close>' + (leftBtn || 'Sluit') + '</button><h2>' + esc(title) + '</h2><span style="width:60px"></span></div><div class="sheetBody">' + body + '</div>';
    sheet.hidden = false; sheet.scrollTop = 0;
  }
  function closeSheet() { sheet.hidden = true; sheet.innerHTML = ''; }

  function placeOptions(sel, withCurrent) {
    var o = '';
    if (withCurrent) o += '<option value="__cur">Huidige locatie</option>';
    o += S.places.map(function (p) { return '<option value="' + p.id + '"' + (p.id === sel ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('');
    return o + '<option value="__other">Ander adres…</option>';
  }

  function placeSheet(p) {
    var isNew = !p; p = p || { id: uid(), name: '', addr: '' };
    openSheet(isNew ? 'Nieuwe plek' : 'Plek wijzigen',
      '<label for="pName">Naam (bijv. Thuis, Kantoor, Klant Jansen)</label><input id="pName" value="' + esc(p.name) + '" autocomplete="off">' +
      '<label for="pAddr">Adres (straat nummer, plaats)</label><input id="pAddr" value="' + esc(p.addr) + '" autocomplete="off">' +
      '<button class="btn" id="pSave" style="margin-top:20px">Opslaan</button>' +
      (isNew ? '' : '<button class="btn danger" id="pDel" style="margin-top:12px">Verwijderen</button>'));
    $('pSave').onclick = function () {
      var name = $('pName').value.trim(), addr = $('pAddr').value.trim();
      if (!name || !addr) return toast('Vul naam en adres in');
      var btn = $('pSave'); btn.textContent = 'Adres opzoeken…';
      var changed = addr !== p.addr;
      p.name = name; p.addr = addr; if (changed) { p.lat = null; p.lon = null; }
      geocode(addr).then(function (g) { p.lat = g.lat; p.lon = g.lon; }).catch(function () { toast('Adres niet gevonden, controleer de schrijfwijze'); }).then(function () {
        if (isNew) S.places.push(p);
        save(); closeSheet(); render();
      });
    };
    if (!isNew) $('pDel').onclick = function () {
      if (!confirm('Deze plek verwijderen? Bestaande ritten blijven staan.')) return;
      S.places = S.places.filter(function (x) { return x.id !== p.id; });
      if (S.settings.homeId === p.id) S.settings.homeId = '';
      if (S.settings.officeId === p.id) S.settings.officeId = '';
      save(); closeSheet(); render();
    };
  }

  /* Rit-formulier: voor achteraf invoeren, wijzigen en afronden na GPS */
  function rideSheet(r, opts) {
    opts = opts || {};
    var isNew = !r || opts.fresh;
    r = r || { id: uid(), date: ymd(new Date()), from: '', to: '', km: 0, deduct: 0, purpose: '' };
    var s = S.settings;
    var fromSel = r.fromId || (r.from ? '__other' : s.homeId || '');
    var toSel = r.toId || (r.to ? '__other' : '');
    var touchedDeduct = !isNew || !!opts.copy;
    var h = '<label for="rDate">Datum</label><input type="date" id="rDate" value="' + r.date + '">' +
      '<label for="rFrom">Van</label><select id="rFrom">' + placeOptions(fromSel) + '</select>' +
      '<input id="rFromT" placeholder="Straat nummer, plaats" value="' + (fromSel === '__other' ? esc(r.from) : '') + '" ' + (fromSel === '__other' ? '' : 'hidden') + ' style="margin-top:8px">' +
      '<div id="rStops"></div><button class="btn ghost small" id="rAddStop" type="button" style="margin-top:8px">+ Tussenstop</button>' +
      '<label for="rTo">Naar</label><select id="rTo">' + placeOptions(toSel) + '</select>' +
      '<input id="rToT" placeholder="Straat nummer, plaats" value="' + (toSel === '__other' ? esc(r.to) : '') + '" ' + (toSel === '__other' ? '' : 'hidden') + ' style="margin-top:8px">' +
      (opts.gps ? '' : '<label class="chk"><input type="checkbox" id="rBack"' + (r.back ? ' checked' : '') + '> Heen en terug</label>') +
      '<label for="rPurpose">Doel / klant</label><input id="rPurpose" value="' + esc(r.purpose) + '" autocomplete="off">' +
      '<label for="rDesc">Omschrijving van de rit (voor declaratie)</label><textarea id="rDesc" rows="3" style="min-height:80px">' + esc(r.desc || '') + '</textarea>' +
      '<label for="rKm">Gereden kilometers (totaal)</label><input id="rKm" inputmode="decimal" value="' + (r.km ? String(r.km).replace('.', ',') : '') + '">' +
      (opts.gps ? '<p class="muted" id="rInfo" style="margin:6px 0 0">' + esc(opts.info || '') + '</p>' : '') +
      '<button class="btn ghost small" id="rCalc" style="margin-top:8px">Bereken route (OpenStreetMap)</button>' +
      '<div id="rRoutes"></div>' +
      '<label for="rCost">Extra kosten (parkeren, tol) in €</label><input id="rCost" inputmode="decimal" value="' + (r.cost ? String(r.cost).replace('.', ',') : '') + '" placeholder="0,00">' +
      '<label for="rDed">Woon-werk afhalen (privé)</label><select id="rDed"><option value="0">Niets aftrekken</option><option value="1">1× thuis–kantoor</option><option value="2">2× thuis–kantoor</option></select>' +
      '<div class="card" style="margin-top:14px"><div class="biz" id="rBiz"></div><div class="muted" id="rPriv"></div></div>' +
      '<button class="btn accent" id="rSave" style="margin-top:14px">Opslaan</button>' +
      (isNew ? '' : '<button class="btn ghost" id="rCopy" style="margin-top:12px">Herhaal deze rit (vandaag)</button>') +
      (opts.fresh || !r.fromId && !r.from && isNew ? '' : '<button class="btn danger" id="rDel" style="margin-top:12px">Rit verwijderen</button>');
    openSheet(opts.title || (isNew ? 'Rit achteraf' : 'Rit wijzigen'), h, opts.leftBtn);
    $('rDed').value = String(r.deduct || 0);

    var stopN = 0;
    function addStop(st) {
      var i = stopN++, v = st ? (st.id || '__other') : '';
      var d = document.createElement('div'); d.className = 'stop'; d.style.marginTop = '8px';
      d.innerHTML = '<div class="row" style="margin:0"><select data-s="' + i + '">' + placeOptions(v) + '</select>' +
        '<button class="btn ghost small" type="button" data-rm="' + i + '" style="flex:0 0 auto" aria-label="Verwijder tussenstop">✕</button></div>' +
        '<input data-t="' + i + '" placeholder="Straat nummer, plaats" value="' + (st && !st.id ? esc(st.name) : '') + '" style="margin-top:8px" ' + (v === '__other' ? '' : 'hidden') + '>';
      $('rStops').appendChild(d);
      var se = d.querySelector('select'), te = d.querySelector('input');
      if (!st) { se.selectedIndex = 0; te.hidden = se.value !== '__other'; }
      se.onchange = function () { te.hidden = se.value !== '__other'; };
      d.querySelector('[data-rm]').onclick = function () { d.remove(); };
    }
    function stopsData() {
      var out = [], rows = $('rStops').querySelectorAll('.stop');
      for (var i = 0; i < rows.length; i++) {
        var v = rows[i].querySelector('select').value, t = rows[i].querySelector('input').value.trim();
        if (v === '__other') { if (t) out.push({ id: '', name: t }); }
        else { var p = place(v); if (p) out.push({ id: p.id, name: p.name }); }
      }
      return out;
    }
    function stopPoints() {
      var rows = $('rStops').querySelectorAll('.stop'), jobs = [];
      for (var i = 0; i < rows.length; i++) {
        var v = rows[i].querySelector('select').value, t = rows[i].querySelector('input').value.trim();
        if (v === '__other') { if (t) jobs.push(geocode(t)); }
        else { var p = place(v); if (p) jobs.push(ensureCoords(p)); }
      }
      return Promise.all(jobs);
    }
    (r.stops || []).forEach(addStop);
    $('rAddStop').onclick = function () { addStop(null); };
    function sel(id, tid) { var v = $(id).value; $(tid).hidden = v !== '__other'; }
    function textOf(id, tid) { var v = $(id).value; if (v === '__other') return $(tid).value.trim(); var p = place(v); return p ? p.name : ''; }
    function guessDeduct() {
      if (touchedDeduct) return;
      var fh = $('rFrom').value === s.homeId && s.homeId, th = $('rTo').value === s.homeId && s.homeId;
      var back = $('rBack') && $('rBack').checked;
      $('rDed').value = String(back ? (fh ? 2 : 0) : (fh ? 1 : 0) + (th ? 1 : 0));
    }
    function recalc() {
      var km = num($('rKm').value), d = +$('rDed').value, c = s.commuteKm || 0;
      var biz = Math.max(0, r1(km - d * c));
      $('rBiz').textContent = fmt(biz) + ' km zakelijk';
      $('rPriv').textContent = 'Privé: ' + fmt(km - biz) + ' km' + (d && !c ? ' (stel eerst thuis–kantoor in onder Meer)' : '');
    }
    $('rFrom').onchange = function () { sel('rFrom', 'rFromT'); guessDeduct(); recalc(); };
    $('rTo').onchange = function () { sel('rTo', 'rToT'); guessDeduct(); recalc(); };
    if ($('rBack')) $('rBack').onchange = function () { guessDeduct(); recalc(); };
    $('rDed').onchange = function () { touchedDeduct = true; recalc(); };
    $('rKm').oninput = recalc;
    if (isNew && !opts.gps) guessDeduct();
    recalc();

    function resolve(id, tid) {
      var v = $(id).value;
      if (v === '__other') {
        var q = $(tid).value.trim();
        if (!q) return Promise.reject(new Error('Vul het adres in'));
        return geocode(q);
      }
      var p = place(v); if (!p) return Promise.reject(new Error('Kies een plek'));
      return ensureCoords(p);
    }
    $('rCalc').onclick = function () {
      var b = $('rCalc'); b.textContent = 'Bezig…';
      Promise.all([resolve('rFrom', 'rFromT'), stopPoints(), resolve('rTo', 'rToT')]).then(function (c) {
        var pts = [c[0]].concat(c[1], [c[2]]);
        return routes(pts).then(function (rs) { return { pts: pts, rs: rs }; });
      }).then(function (o) {
        var back = $('rBack') && $('rBack').checked, f = back ? 2 : 1;
        function pick(i) { $('rKm').value = fmt(o.rs[i].km * f); recalc(); var bs = $('rRoutes').querySelectorAll('button'); for (var k = 0; k < bs.length; k++) bs[k].classList.toggle('accent', k === i); }
        var h = '<div class="hint"><b>Gevonden adressen</b><br>' + o.pts.map(function (p) { return esc(p.found || p.name || '?'); }).join('<br>↓<br>') +
          '<p class="muted" style="margin:8px 0 0">Klopt een adres niet? Typ het dan volledig, met plaatsnaam.</p></div>' +
          '<div class="muted" style="font-size:14px;font-weight:700">Kies de route die je reed' + (back ? ' (heen en terug is verdubbeld)' : '') + '</div>';
        o.rs.forEach(function (x, i) { h += '<button class="btn ghost" type="button" data-rt="' + i + '" style="margin-top:8px">' + (i ? 'Alternatief ' + i : 'Snelste route') + ': ' + fmt(x.km * f) + ' km · ' + x.min + ' min</button>'; });
        $('rRoutes').innerHTML = h;
        var bs = $('rRoutes').querySelectorAll('button');
        for (var k = 0; k < bs.length; k++) bs[k].onclick = (function (i) { return function () { pick(i); }; })(k);
        pick(0); b.textContent = 'Bereken route (OpenStreetMap)';
      }).catch(function (e) { b.textContent = 'Bereken route (OpenStreetMap)'; toast(e.message); });
    };
    $('rSave').onclick = function () {
      var km = num($('rKm').value);
      var from = textOf('rFrom', 'rFromT'), to = textOf('rTo', 'rToT');
      if (!from || !to) return toast('Vul van en naar in');
      if (km <= 0) return toast('Vul de kilometers in of tik op Bereken route');
      r.date = $('rDate').value || ymd(new Date());
      r.from = from; r.to = to;
      r.fromId = $('rFrom').value.indexOf('__') === 0 ? '' : $('rFrom').value;
      r.toId = $('rTo').value.indexOf('__') === 0 ? '' : $('rTo').value;
      r.back = $('rBack') ? $('rBack').checked : false;
      r.stops = stopsData(); r.desc = $('rDesc').value.trim(); r.cost = Math.round(num($('rCost').value) * 100) / 100;
      r.purpose = $('rPurpose').value.trim(); r.km = r1(km); r.deduct = +$('rDed').value;
      if (opts.gps) { r.method = 'gps'; r.startTs = opts.startTs; r.endTs = opts.endTs; }
      else if (!r.method) r.method = 'handmatig';
      if (S.rides.indexOf(r) < 0) S.rides.push(r);
      save();
      if (opts.gps) { active = null; saveActive(); }
      closeSheet(); tab = 'ritten'; render(); toast('Opgeslagen');
    };
    if ($('rCopy')) $('rCopy').onclick = function () {
      var c = JSON.parse(JSON.stringify(r));
      c.id = uid(); c.date = ymd(new Date()); delete c.startTs; delete c.endTs; c.method = 'handmatig';
      closeSheet(); rideSheet(c, { fresh: true, copy: true, title: 'Rit herhalen' });
    };
    if ($('rDel')) $('rDel').onclick = function () {
      if (!confirm('Deze rit verwijderen?')) return;
      S.rides = S.rides.filter(function (x) { return x.id !== r.id; }); save(); closeSheet(); render();
    };
  }

  /* ---------- rit met GPS ---------- */
  function startSheet() {
    var s = S.settings;
    openSheet('Start rit',
      '<p class="hint">Houd de app open en het scherm aan tijdens het rijden (telefoon in de houder). Gaat het scherm toch uit, dan vult de app het gat achteraf aan met een routeberekening.</p>' +
      '<label for="aPurpose">Doel / klant</label><input id="aPurpose" autocomplete="off">' +
      '<button class="btn accent big" id="aGo" style="margin-top:20px">Begin met rijden</button>');
    $('aGo').onclick = function () {
      if (!navigator.geolocation) return toast('Deze telefoon geeft geen locatie door');
      active = { id: uid(), startTs: Date.now(), purpose: $('aPurpose').value.trim(), km: 0, last: null, first: null, gaps: 0, estimated: false };
      saveActive(); beginWatch(); showActive();
    };
  }

  function beginWatch() {
    if (watchId != null) return;
    watchId = navigator.geolocation.watchPosition(onPos, function (e) {
      toast(e.code === 1 ? 'Locatie staat uit voor deze app (Instellingen > Privacy)' : 'Geen GPS-signaal');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    getLock();
  }
  function getLock() {
    if (!active || !('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {});
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) getLock(); });

  function onPos(p) {
    if (!active) return;
    var c = p.coords;
    if (c.accuracy > 60) return;
    var pt = { lat: c.latitude, lon: c.longitude, t: p.timestamp };
    if (!active.first) active.first = pt;
    var L = active.last;
    if (L) {
      var d = hav(L, pt), dt = (pt.t - L.t) / 1000;
      if (dt > 45 && d > 300) {
        /* scherm was uit of geen signaal: vul het gat met een route */
        active.gaps++;
        var from = { lat: L.lat, lon: L.lon };
        pending.push(routeKm(from, pt).then(function (km) { active.km += km; }).catch(function () { active.km += d * 1.3 / 1000; active.estimated = true; }).then(saveActive));
      } else if (d >= 8 && dt > 0 && d / dt < 70) {
        active.km += d / 1000;
      } else if (d < 8) {
        return;
      } else { return; }
    }
    active.last = pt;
    saveActive();
    updLive();
  }

  function elapsed() {
    var m = Math.floor((Date.now() - active.startTs) / 60000);
    return Math.floor(m / 60) + ':' + pad(m % 60) + ' u';
  }
  function updLive() {
    var k = $('liveKm'); if (k && active) { k.textContent = fmt(active.km); $('liveT').textContent = elapsed() + (active.gaps ? ' · ' + active.gaps + '× gat aangevuld' : ''); }
  }
  function showActive() {
    openSheet('Rit loopt',
      '<div class="live"><div class="km" id="liveKm">0,0</div><div class="unit">km</div><p class="muted" id="liveT"></p></div>' +
      '<p class="hint">' + (active.purpose ? 'Doel: ' + esc(active.purpose) + '. ' : '') + 'Laat de app open staan. Je kunt dit venster sluiten, de rit loopt door zolang de app open is.</p>' +
      '<button class="btn accent big" id="aStop" style="margin-top:20px">Stop rit</button>' +
      '<button class="btn danger" id="aCancel" style="margin-top:12px">Rit weggooien</button>', 'Sluit');
    updLive(); clearInterval(tick); tick = setInterval(updLive, 5000);
    $('aStop').onclick = stopRide;
    $('aCancel').onclick = function () {
      if (!confirm('Deze rit weggooien? Er wordt niets opgeslagen.')) return;
      endWatch(); active = null; saveActive(); closeSheet(); render();
    };
  }
  function endWatch() {
    if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
    if (wakeLock) { try { wakeLock.release(); } catch (e) {} wakeLock = null; }
    clearInterval(tick);
  }

  function stopRide() {
    $('aStop').textContent = 'Even rekenen…';
    var finish = function (pos) {
      /* laatste stukje tot de huidige positie */
      if (pos && active.last) {
        var d = hav(active.last, { lat: pos.coords.latitude, lon: pos.coords.longitude });
        if (d >= 8 && d < 300) active.km += d / 1000;
        active.last = { lat: pos.coords.latitude, lon: pos.coords.longitude, t: pos.timestamp };
      }
      Promise.all(pending).then(function () {
        pending = []; endWatch(); saveActive();
        var A = active, endTs = Date.now();
        var from = A.first && nearestPlace(A.first), to = A.last && nearestPlace(A.last);
        var r = { id: A.id, date: ymd(new Date(A.startTs)), from: from ? from.name : '', to: to ? to.name : '', fromId: from ? from.id : '', toId: to ? to.id : '', purpose: A.purpose, km: r1(A.km), deduct: 0 };
        var s = S.settings;
        r.deduct = (from && from.id === s.homeId ? 1 : 0) + (to && to.id === s.homeId ? 1 : 0);
        var info = 'Gemeten met GPS' + (A.gaps ? ', ' + A.gaps + ' gat(en) aangevuld met routeberekening' : '') + (A.estimated ? ' (geschat, controleer dit)' : '') + '.';
        if (A.km < 0.1) info = 'Er is bijna niets gemeten. Controleer of locatie aan stond, of tik op Bereken route.';
        rideSheet(r, { gps: true, info: info, startTs: A.startTs, endTs: endTs, title: 'Rit afronden', leftBtn: 'Terug' });
        var names = [];
        if (!from && A.first) names.push(['rFrom', 'rFromT', A.first]);
        if (!to && A.last) names.push(['rTo', 'rToT', A.last]);
        names.forEach(function (n) {
          $(n[0]).value = '__other'; $(n[1]).hidden = false; $(n[1]).placeholder = 'Adres opzoeken…';
          reverse(n[2]).then(function (t) { if (!$(n[1]).value) $(n[1]).value = t; }).catch(function () { $(n[1]).placeholder = 'Vul het adres in'; });
        });
      });
    };
    navigator.geolocation.getCurrentPosition(finish, function () { finish(null); }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 });
  }

  /* ---------- export ---------- */
  function shareOrSave(name, type, text) {
    var blob = new Blob([text], { type: type });
    var file = new File([blob], name, { type: type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(function () {});
    } else {
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
    }
  }
  function csv() {
    var q = function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; };
    var rows = [['Datum', 'Van', 'Tussenstops', 'Naar', 'Doel', 'Omschrijving', 'Totaal km', 'Privé km', 'Zakelijk km', 'Kosten €'].map(q).join(';')];
    var tz = 0, tp = 0, tb = 0;
    monthRides(repMonth).forEach(function (r) {
      rows.push([r.date, r.from, (r.stops || []).map(function (x) { return x.name; }).join(' | '), r.to, r.purpose, r.desc || ''].map(q).concat([fmt(r.km), fmt(privateKm(r)), fmt(business(r)), fmt(r.cost || 0)]).join(';'));
      tz += r.km; tp += privateKm(r); tb += business(r);
    });
    rows.push(['Totaal', '', '', '', '', ''].map(q).concat([fmt(tz), fmt(tp), fmt(tb)]).join(';'));
    shareOrSave('ritten-' + repMonth + '.csv', 'text/csv', '\ufeff' + rows.join('\r\n'));
  }

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('button'); if (!t) return;
    if (t.hasAttribute('data-close')) { if (active && sheet.querySelector('#liveKm')) { closeSheet(); render(); } else closeSheet(); return; }
    if (t.dataset.tab) { tab = t.dataset.tab; render(); window.scrollTo(0, 0); return; }
    if (t.dataset.ride) { rideSheet(S.rides.filter(function (r) { return r.id === t.dataset.ride; })[0]); return; }
    if (t.dataset.place) { placeSheet(place(t.dataset.place)); return; }
    switch (t.dataset.act) {
      case 'start': startSheet(); break;
      case 'openActive': showActive(); break;
      case 'achteraf': rideSheet(null); break;
      case 'newPlace': placeSheet(null); break;
      case 'prevM': shiftMonth(-1); break;
      case 'nextM': shiftMonth(1); break;
      case 'csv': csv(); break;
      case 'print': window.print(); break;
      case 'export': shareOrSave('ritjes-backup-' + ymd(new Date()) + '.json', 'application/json', JSON.stringify(S)); break;
      case 'import': $('file').click(); break;
    }
  });
  function shiftMonth(n) {
    var p = repMonth.split('-'); var d = new Date(+p[0], +p[1] - 1 + n, 1); repMonth = ym(d); renderRapport();
  }

  /* ---------- start ---------- */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      reg.addEventListener('updatefound', function () {
        var w = reg.installing;
        if (w) w.addEventListener('statechange', function () { if (w.state === 'activated' && navigator.serviceWorker.controller && !active) location.reload(); });
      });
    }).catch(function () {});
  }
  render();
  if (active) { beginWatch(); }
})();
