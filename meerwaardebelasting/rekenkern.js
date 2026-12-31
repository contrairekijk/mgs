/* Rekenkern Belgische meerwaardebelasting, algemene categorie aan 10%.
   Geen DOM en geen netwerk: de pagina laadt dit bestand en de tests ook.

   Vindplaatsen: circulaire 2026/C/74 (rn.) en de reparatiewet die de Kamer op 17/12/2026 goedkeurde.
   Een nieuw inkomstenjaar toevoegen: vul REGELS aan en publiceer een koersen-JJJJ.csv. */
(function (root) {
  'use strict';

  const JAAR = 2026;
  const FOTO = '2025-12-31';            // rn. 158: laatste slotkoers van 2025
  const KEUZE_TOT = '2030-12-31';       // rn. 167: keuze voor de historische aankoopwaarde
  const VANAF = '2015-01-02';           // eerste dag met ECB-koersen in de meegeleverde bestanden
  const REGELS = { 2026: { vrij: 10000, tarief: 0.10, schijf: 1000 } };
  const MINI = 1e-7;

  const FUTURES = /^(Futures|Options On Futures|CFDs)/;   // resultaat enkel tegen de koers van de afsluitdag
  const OPTIES = /Option|Warrants/;

  // ---------------------------------------------------------------- lezen

  /** Getal uit een statement: punt als decimaal, komma als duizendtal. */
  function num(s) {
    if (typeof s === 'number') return s;
    s = String(s == null ? '' : s).trim().replace(/,/g, '');
    return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : NaN;
  }

  /** Getal zoals een Belgische gebruiker het typt of uit Excel plakt. */
  function getal(s) {
    if (typeof s === 'number') return s;
    s = String(s == null ? '' : s).replace(/[\s\u00a0\u202f€$£]/g, '').replace(/^\+/, '').replace('−', '-');
    if (!s) return NaN;
    const k = s.lastIndexOf(','), p = s.lastIndexOf('.');
    if (k >= 0 && p >= 0) s = k > p ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (k >= 0) s = (s.match(/,/g).length > 1) ? s.replace(/,/g, '') : s.replace(',', '.');
    else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');   // 1.250 = duizendtal
    return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
  }

  function csv(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        if (row.length > 1 || row[0]) rows.push(row);
        row = [];
      } else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  const MAAND = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
  function periode(s) {
    const d = [...String(s).matchAll(/([A-Za-z]+) (\d{1,2}), (\d{4})/g)]
      .map(m => MAAND[m[1].toLowerCase()] && `${m[3]}-${String(MAAND[m[1].toLowerCase()]).padStart(2, '0')}-${m[2].padStart(2, '0')}`)
      .filter(Boolean);
    return d.length ? [d[0], d[d.length - 1]] : [null, null];
  }
  const dagErna = (d, n = 1) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const catNorm = c => String(c || '').split(' - ')[0].trim();
  const symNorm = s => String(s || '').trim().replace(/(\d)\.0+(?=\s|$)/g, '$1');

  /** Leest een Engelstalig Activity Statement (CSV) van IBKR of een aangesloten broker zoals Lynx.
      Kolommen worden op naam gelezen, nooit op volgorde. */
  function leesStatement(text, naam) {
    text = String(text).replace(/^\uFEFF/, '');
    const kop = text.slice(0, 400).trimStart();
    if (kop.startsWith('%PDF')) throw new Error('Dit is een PDF. Kies bij het downloaden voor CSV.');
    if (kop.startsWith('PK')) throw new Error('Dit is een Excel- of zipbestand. Kies bij het downloaden voor CSV.');
    if (kop.startsWith('<')) throw new Error('Dit is een HTML-bestand. Kies bij het downloaden voor CSV.');
    if (/^[^,\n]*;/.test(kop)) throw new Error('Dit bestand is opnieuw bewaard, wellicht door Excel. Download het opnieuw en open het niet vooraf.');

    const st = {
      naam, titel: '', van: null, tot: null, rek: '', basis: '', klant: '', trades: [], sub: [], open: [], openTot: [], mtm: [],
      ca: [], xfer: [], instr: {}, broker: [], brokerTotaal: null, fxEind: {}, forexN: 0, forexRes: 0, grants: 0, over: []
    };
    const kolom = {}, info = {};
    for (const r of csv(text)) {
      const sec = r[0].trim(), soort = (r[1] || '').trim();
      if (soort === 'Header') { kolom[sec] = r.slice(2).map(x => x.trim()); continue; }
      const h = kolom[sec];
      if (!h) continue;
      const o = {};
      h.forEach((k, i) => { if (k && !(k in o)) o[k] = (r[i + 2] ?? '').trim(); });

      if (sec === 'Statement' || sec === 'Account Information') { info[o['Field Name']] = o['Field Value']; continue; }
      const cat = catNorm(o['Asset Category']);

      if (sec === 'Trades') {
        if (soort === 'SubTotal') {
          if (cat && cat !== 'Forex') st.sub.push({ acc: o.Account || '', cat, ccy: o.Currency, sym: symNorm(o.Symbol), q: num(o.Quantity), bruto: num(o.Proceeds ?? o['Notional Value']), res: num(o['Realized P/L']) });
          continue;
        }
        if (soort !== 'Data') continue;
        const disc = o.DataDiscriminator || 'Order';
        if (disc !== 'Order' && disc !== 'Trade') continue;                 // ClosedLot e.d.
        if (cat === 'Forex') { if (disc === 'Order') st.forexN++; continue; }
        const m = /^(\d{4}-\d\d-\d\d)(?:, ?(\d\d:\d\d(?::\d\d)?))?/.exec(o['Date/Time'] || '');
        const q = num(o.Quantity), px = num(o['T. Price']);
        const bruto = Math.abs(num(o.Proceeds ?? o['Notional Value']));
        const t = { acc: o.Account || '', disc, cat, ccy: o.Currency, sym: symNorm(o.Symbol), d: m && m[1], dt: m && m[1] + ' ' + (m[2] || '00:00:00'), q, px, bruto, res: num(o['Realized P/L']), codes: (o.Code || '').split(/[;,\s]+/).filter(Boolean) };
        if (!m || !q || isNaN(q) || isNaN(bruto) || !/^[A-Z]{3}$/.test(t.ccy)) { st.over.push(`Trades: ${t.sym || 'onbekend'} ${o['Date/Time'] || ''}`); continue; }
        st.trades.push(t);
      } else if (sec === 'Open Positions') {
        if (soort === 'Total') continue;
        if (soort !== 'Data' || (o.DataDiscriminator && o.DataDiscriminator !== 'Summary')) continue;
        const q = num(o.Quantity), mult = num(o.Mult) || 1, close = num(o['Close Price']), val = num(o.Value);
        if (!q || isNaN(q)) { st.over.push(`Open Positions: ${o.Symbol}`); continue; }
        const fut = FUTURES.test(cat);
        st.open.push({ acc: o.Account || '', cat, ccy: o.Currency, sym: symNorm(o.Symbol), q, mult, close, cu: !fut && val ? Math.abs(val / q) : close * mult, kost: Math.abs(num(o['Cost Basis']) / q) || null });
      } else if (sec === 'Mark-to-Market Performance Summary') {
        if (soort === 'Data' && o.Symbol && cat !== 'Forex' && !/^Total/.test(cat)) st.mtm.push({ acc: o.Account || '', cat, sym: symNorm(o.Symbol), q: num(o['Prior Quantity']), px: num(o['Prior Price']) });
      } else if (sec === 'Realized & Unrealized Performance Summary') {
        if (soort !== 'Data') continue;
        const res = num(o['Realized Total']);
        if (/^Total \(All/.test(cat)) st.brokerTotaal = res;
        else if (cat === 'Forex') st.forexRes += res || 0;
        else if (o.Symbol && !/^Total/.test(cat)) st.broker.push({ acc: o.Account || '', cat, sym: symNorm(o.Symbol), res: res || 0 });
      } else if (sec === 'Corporate Actions') {
        if (soort !== 'Data' || !o.Description || /^Total/.test(cat)) continue;
        const m = /^(\d{4}-\d\d-\d\d)(?:, ?(\d\d:\d\d:\d\d))?/.exec(o['Date/Time'] || o['Report Date'] || '');
        if (m) st.ca.push({ acc: o.Account || '', cat, ccy: o.Currency, d: m[1], dt: m[1] + ' ' + (m[2] || '23:59:58'), oms: o.Description.replace(/\s+/g, ' '), q: num(o.Quantity) || 0, bruto: num(o.Proceeds) || 0, res: num(o['Realized P/L']) || 0 });
      } else if (sec === 'Transfers') {
        const q = num(o.Qty ?? o.Quantity), dm = /^\d{4}-\d\d-\d\d/.exec(o.Date || '');
        if (soort === 'Data' && o.Symbol && o.Symbol !== '--' && q && dm && !/^Total/.test(cat)) st.xfer.push({ acc: o.Account || '', cat, ccy: o.Currency, sym: symNorm(o.Symbol), d: dm[0], q: /out/i.test(o.Direction || '') ? -Math.abs(q) : Math.abs(q) });
      } else if (sec === 'Grant Activity') {
        if (soort === 'Data' && o.Symbol && !/^Total/.test(o.Symbol)) st.grants++;
      } else if (sec === 'Financial Instrument Information') {
        if (soort !== 'Data') continue;
        for (const a of (o.Symbol || '').split(',')) {                       // een cel kan aliassen bevatten: "SDF, SDFd"
          const s = symNorm(a); if (!s) continue;
          const k = cat + '|' + s;
          if (!st.instr[k] || !st.instr[k].id) st.instr[k] = { id: /^[A-Z0-9]{6,12}$/.test(o['Security ID'] || '') ? o['Security ID'] : '', naam: o.Description || '', type: o.Type || '', mult: num(o.Multiplier) || 1 };
        }
      } else if (sec === 'Forex Balances') {
        const w = num(o['Close Price']);
        if (soort === 'Data' && /^[A-Z]{3}$/.test(o.Description || '') && w > 0) st.fxEind[o.Description] = w;
      } else if (sec === 'Base Currency Exchange Rate') {
        const w = num(o.Rate);
        if (soort === 'Data' && /^[A-Z]{3}$/.test(o.Currency || '') && w > 0) st.fxEind[o.Currency] ??= w;
      }
    }
    st.titel = info.Title || ''; [st.van, st.tot] = periode(info.Period || '');
    st.rek = info.Account || ''; st.basis = info['Base Currency'] || ''; st.klant = info['Customer Type'] || '';
    if (!st.titel || !st.tot) throw new Error('Geen Engelstalig Activity Statement herkend. Kies bij het downloaden: Activity Statement, taal English, formaat CSV.');
    if (!kolom['Trades'] && !kolom['Open Positions']) throw new Error('Dit statement bevat geen transacties en geen posities. Kies het standaard Activity Statement.');
    // Met uitvoeringsdetails staan orders en deeluitvoeringen er dubbel in: enkel de orders tellen.
    if (st.trades.some(t => t.disc === 'Order')) st.trades = st.trades.filter(t => t.disc === 'Order');
    return st;
  }

  function datumIn(s) {
    s = String(s || '').trim();
    let m = /^(\d{4})-(\d\d?)-(\d\d?)/.exec(s);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = /^(\d\d?)[/.-](\d\d?)[/.-](\d{4})$/.exec(s);
    if (m && +m[2] <= 12 && +m[1] <= 31) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return '';
  }

  // ---------------------------------------------------------------- wisselkoersen

  const tab = {}; let dagen = [];
  /** ECB-bestand: Datum, dan per munt hoeveel eenheden 1 EUR waard is. */
  function laadKoersen(text) {
    const [h, ...rs] = text.trim().split(/\r?\n/).map(l => l.split(','));
    for (const r of rs) { const o = {}; h.forEach((c, i) => { if (i && r[i]) o[c] = Number(r[i]); }); tab[r[0]] = o; }
    dagen = Object.keys(tab).sort();
    return { van: dagen[0], tot: dagen[dagen.length - 1] };
  }
  /** EUR per eenheid op dag d: de koers van die dag, of op een sluitingsdag de laatst gepubliceerde.
      Na de laatste geladen dag: null, zodat er nooit stilzwijgend een oude koers gebruikt wordt. */
  function koers(ccy, d, hand) {
    if (ccy === 'EUR') return { r: 1, d };
    const h = hand && hand[ccy + '|' + d];
    if (h > 0) return { r: 1 / h, d, hand: true };
    const c = ccy === 'CNH' ? 'CNY' : ccy;
    if (!dagen.length || d < dagen[0] || d > dagen[dagen.length - 1]) return null;
    let lo = 0, hi = dagen.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (dagen[m] <= d) lo = m; else hi = m - 1; }
    for (let i = lo; i >= 0 && i > lo - 5; i--) { const x = tab[dagen[i]][c]; if (x) return { r: 1 / x, d: dagen[i] }; }
    return null;
  }

  /** De dag tot en met `tot` waarop een munt het meest euro waard was: de gunstigste aankoopdag voor wie zijn historische prijs wil gebruiken. */
  function uiterste(ccy, tot) {
    const c = ccy === 'CNH' ? 'CNY' : ccy; let b = null;
    for (const d of dagen) { if (d > tot) break; const x = tab[d][c]; if (x && (!b || 1 / x > b.r)) b = { r: 1 / x, d }; }
    return b;
  }

  // ---------------------------------------------------------------- corporate actions

  function groepeerCA(rijen) {
    const g = new Map();
    for (const r of rijen) {
      const b = /^(.+?) ?\(([A-Z0-9]+)\) ?(.*)$/.exec(r.oms), s = /\(([^,()]+), ?(.+), ?([A-Z0-9]*)\)$/.exec(r.oms);
      const e = { ...r, bron: b ? { sym: symNorm(b[1]), id: b[2] } : null, doel: s ? { sym: symNorm(s[1]), naam: s[2], id: s[3] } : null, actie: b ? b[3] : r.oms };
      const k = r.acc + '|' + r.dt + '|' + (e.bron ? e.bron.id : r.oms);
      if (!g.has(k)) g.set(k, { t: 'ca', acc: r.acc, d: r.d, dt: r.dt, cat: r.cat, bron: e.bron, actie: e.actie, rijen: [] });
      g.get(k).rijen.push(e);
    }
    return [...g.values()];
  }

  // ---------------------------------------------------------------- berekening

  /** inp: { st:[statements], hand:[rijen], H:{id:EUR}, D:{id:aankoopdag}, A:{id:EUR}, V:{id:%}, FX:{'USD|datum':koers}, fxFoto:'broker'|'ecb', jaar } */
  function bereken(inp) {
    const jaar = inp.jaar || JAAR, eind = jaar + '-12-31';
    const H = inp.H || {}, D = inp.D || {}, A = inp.A || {}, V = inp.V || {}, FX = inp.FX || {};
    const uit = { jaar, rijen: [], punten: [], checks: [], open: [], keuze: [], vraagFx: {}, vraagA: {}, vraagV: {}, effect: new Map(), nodigVanaf: null, rekeningen: [], forex: 0, forexN: 0, fxBron: {} };
    const punt = (id, ernst, tekst, extra) => { const p = uit.punten.find(x => x.id === id); if (p) { if (extra && !p.extra.includes(extra)) p.extra.push(extra); } else uit.punten.push({ id, ernst, tekst, extra: extra ? [extra] : [] }); };
    const fx26 = (ccy, d) => { const k = koers(ccy, d, FX); if (!k) { uit.vraagFx[ccy + '|' + d] = 1; return null; } if (ccy === 'CNH') punt('cnh', 'let', 'CNH is omgerekend tegen de ECB-koers voor CNY.'); return k.r; };
    const fxH = (ccy, d) => { const k = koers(ccy, d, FX); if (!k && d <= FOTO && (!uit.nodigVanaf || d < uit.nodigVanaf)) uit.nodigVanaf = d; return k ? k.r : null; };
    let teller = 0;

    const pos = (S, key, e) => { let p = S.get(key); if (!p) S.set(key, p = { key, sym: e.sym, naam: e.naam || '', cat: e.cat, type: e.type || '', ccy: e.ccy, lots: [] }); return p; };
    const effect = (key, e) => { let x = uit.effect.get(key); if (!x) uit.effect.set(key, x = { key, sym: e.sym, naam: e.naam || '', type: e.type || '', cat: e.cat, broker: null, res: 0, resH: 0, niet: 0, n: 0, open: false }); if (!x.naam && e.naam) x.naam = e.naam; return x; };

    /** Een lot sluiten. In fase 1 (vóór het fotomoment) enkel de lots bijhouden. */
    function sluit(rek, S, p, lot, take, e, fase) {
      const lang = lot.q > 0;
      if (fase === 2 && e.d >= jaar + '-01-01') {
        const fxs = fx26(e.ccy, e.d);
        const lotEUR = lot.soort === 'onbekend' ? (A[lot.id] >= 0 ? A[lot.id] : null) : lot.fx == null ? null : lot.cu * lot.fx;
        const c = e.codes || [], optie = OPTIES.test(p.cat), nul = e.waardeloos || (c.includes('Ep') && lang) || (optie && (c.includes('Ex') || c.includes('A')));
        if (lot.soort === 'onbekend' && !nul) uit.vraagA[lot.id] = { id: lot.id, rek, sym: p.sym, naam: p.naam, reden: lot.reden, d: e.d, waarde: A[lot.id] ?? null, q: (uit.vraagA[lot.id] ? uit.vraagA[lot.id].q : 0) + take };
        let res = null;
        if (fxs != null && lotEUR != null) {
          if (FUTURES.test(p.cat)) res = take * (e.cu - lot.cu) * fxs * (lang ? 1 : -1);
          else res = lang ? take * (e.cu * fxs - lotEUR) : take * (lotEUR - e.cu * fxs);
        }
        const r = { rek, key: p.key, sym: p.sym, naam: p.naam, type: p.type, cat: p.cat, d: e.d, vid: e.vid, q: take, lang, ccy: e.ccy, su: e.cu, fxs, ld: lot.d, soort: lot.soort, cu: lot.cu, lccy: lot.ccy, lfx: lot.fx, lotEUR, H: lot.H || null, res, resH: res, niet: 0, vlag: e.vlag || '' };
        if (c.includes('Ep') && lang) { r.niet = res; r.res = r.resH = 0; r.vlag = 'vervallen'; }
        else if (c.includes('Ep')) { r.niet = res; r.res = r.resH = 0; r.vlag = 'premie'; }
        else if (optie && (c.includes('Ex') || c.includes('A'))) { r.niet = res; r.res = r.resH = 0; r.vlag = 'uitoefening'; }
        else if (e.waardeloos) { r.niet = res; r.res = r.resH = 0; r.vlag = 'geschrapt'; }
        // rn. 167-168: gemiddelde historische aankoopwaarde, enkel als ze hoger is, hoogstens tot nul.
        if (lang && lot.soort === 'foto' && lot.H > lotEUR && r.res > 0 && e.d <= KEUZE_TOT) r.resH = Math.max(0, take * (e.cu * fxs - lot.H));
        uit.rijen.push(r);
      }
      lot.q -= lang ? take : -take;
      if (Math.abs(lot.q) < MINI) p.lots.shift();
    }

    function boek(rek, S, e, fase) {
      const p = pos(S, e.key, e); let rest = e.q; e.vid = e.vid || ++teller;
      while (Math.abs(rest) > MINI && p.lots.length && Math.sign(p.lots[0].q) !== Math.sign(rest)) {
        const take = Math.min(Math.abs(rest), Math.abs(p.lots[0].q));
        sluit(rek, S, p, p.lots[0], take, e, fase);
        rest += rest < 0 ? take : -take;
      }
      if (Math.abs(rest) <= MINI) return;
      const f = fase === 2 ? fx26(e.ccy, e.d) : fxH(e.ccy, e.d);
      if (rest > 0) p.lots.push({ q: rest, cu: e.cu, ccy: e.ccy, fx: f, d: e.d, soort: 'aankoop' });
      else if ((e.codes || []).includes('O')) p.lots.push({ q: rest, cu: e.cu, ccy: e.ccy, fx: f, d: e.d, soort: 'short' });
      else if (fase === 2) {                                                // verkoop zonder bekende aankoop
        const lot = { q: -rest, cu: null, ccy: e.ccy, fx: null, d: '', soort: 'onbekend', id: `${rek}|${e.key}|${e.dt}`, reden: 'aankoop of positie per 31/12/2025 ontbreekt' };
        p.lots.unshift(lot); sluit(rek, S, p, lot, -rest, e, fase);
      }
    }

    function corporate(rek, S, g, fase, sleutel) {
      const oud = g.bron ? sleutel(g.cat, g.bron.sym, g.bron.id, S) : null, p = oud && S.get(oud);
      const uitR = g.rijen.filter(r => r.q < 0), inR = g.rijen.filter(r => r.q > 0), cash = g.rijen.reduce((a, r) => a + r.bruto, 0);
      const doelKey = r => r.doel ? sleutel(g.cat, r.doel.sym, r.doel.id, S) : oud;
      const naam = g.bron ? g.bron.sym : g.rijen[0].oms.slice(0, 40), dag = g.d.split('-').reverse().join('/');
      const schaal = (l, f) => ({ ...l, q: l.q * f, cu: l.cu == null ? null : l.cu / f, H: l.H ? l.H / f : l.H });
      const v = /\bSplit (\d+(?:\.\d+)?) for (\d+(?:\.\d+)?)/.exec(g.actie);
      if (v) {
        if (p) p.lots = p.lots.map(l => schaal(l, Number(v[1]) / Number(v[2])));
        if (fase === 2) punt('split', 'info', 'Splitsing neutraal verwerkt: aantal en aanschaffingswaarde per stuk omgerekend.', `${naam} ${v[1]} voor ${v[2]} (${dag})`);
        return;
      }
      if (uitR.length && !inR.length) {
        for (const r of uitR) {
          const k = doelKey(r) || oud, pp = S.get(k) || p; if (!pp) continue;
          const e = { key: pp.key, sym: pp.sym, naam: pp.naam, cat: pp.cat, type: pp.type, ccy: r.ccy, d: g.d, dt: g.dt, q: r.q, cu: Math.abs(r.bruto / r.q), codes: ['C'], vlag: 'overname', waardeloos: !(r.bruto > 0) };
          boek(rek, S, e, fase);
          if (fase === 2) punt(r.bruto > 0 ? 'cash' : 'geschrapt', 'let', r.bruto > 0 ? 'Overname of terugbetaling in cash verwerkt als verkoop.' : 'Geschrapt of waardeloos effect: niet als minderwaarde meegerekend, want er is geen overdracht onder bezwarende titel. De circulaire regelt dit niet uitdrukkelijk.', `${naam} (${dag})`);
        }
        return;
      }
      if (uitR.length && inR.length) {
        const van = [...new Set(uitR.map(doelKey))], naar = [...new Set(inR.map(doelKey))];
        const qU = -uitR.reduce((a, r) => a + r.q, 0), qI = inR.reduce((a, r) => a + r.q, 0), bron = S.get(van[0]) || p;
        if (van.length === 1 && naar.length === 1 && Math.abs(cash) < 0.005 && bron) {
          const f = qI / qU, r0 = inR[0], lots = bron.lots.map(l => schaal(l, f));
          if (naar[0] === bron.key) { bron.lots = lots; if (r0.doel) bron.sym = r0.doel.sym; return; }   // enkel een nieuwe ISIN of ticker
          S.delete(bron.key);
          const n = pos(S, naar[0], { sym: r0.doel ? r0.doel.sym : bron.sym, naam: r0.doel ? r0.doel.naam : bron.naam, cat: bron.cat, type: bron.type, ccy: bron.ccy });
          n.lots = lots.concat(n.lots).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
          if (fase === 2 && naar[0] !== van[0]) punt('omruil', 'let', 'Omruiling van aandelen neutraal verwerkt, met behoud van de oorspronkelijke aanschaffingswaarde.', `${naam} naar ${n.sym} (${dag})`);
          return;
        }
        // Cash én aandelen, of meerdere nieuwe effecten: niet automatisch te verdelen.
        if (bron) bron.lots = [];
        for (const r of inR) nieuwOnbekend(rek, S, doelKey(r), r, g, 'omruiling met cash of meerdere effecten');
        if (fase === 2) punt('gemengd', 'fout', 'Omruiling met cash of meerdere effecten: werk het resultaat zelf uit, ze zit niet in het cijfer.', `${naam} (${dag})`);
        return;
      }
      for (const r of inR) {
        const k = doelKey(r); if (!k) continue;
        if (/^Spin-?off/i.test(g.actie) && k !== oud && p && p.lots.length) {
          // Reparatiewet: de oorspronkelijke waarde wordt verdeeld over oude en nieuwe aandelen via een wettelijke sleutel.
          const id = `${rek}|${oud}|${k}`, deel = Math.min(100, Math.max(0, V[id] || 0)) / 100, tot = p.lots.reduce((a, l) => a + l.q, 0), f = r.q / tot;
          const n = pos(S, k, { sym: r.doel.sym, naam: r.doel.naam, cat: p.cat, type: '', ccy: p.ccy });
          n.lots.push(...p.lots.map(l => ({ ...l, q: l.q * f, cu: l.cu == null ? null : l.cu * deel / f, H: l.H ? l.H * deel / f : l.H, soort: l.soort })));
          p.lots.forEach(l => { if (l.cu != null) l.cu *= 1 - deel; if (l.H) l.H *= 1 - deel; });
          if (fase === 2) { uit.vraagV[id] = { id, oud: p.sym, nieuw: r.doel.sym, d: g.d, deel: V[id] ?? null, keys: [oud, k] }; }
        } else nieuwOnbekend(rek, S, k, r, g, /Stock Dividend/i.test(g.actie) ? 'aandelen uit stockdividend' : /Right/i.test(g.actie) ? 'rechten toegekend' : 'toegekend via corporate action');
      }
    }
    function nieuwOnbekend(rek, S, key, r, g, reden) {
      const n = pos(S, key, { sym: r.doel ? r.doel.sym : g.bron.sym, naam: r.doel ? r.doel.naam : '', cat: g.cat, ccy: r.ccy });
      n.lots.push({ q: r.q, cu: null, ccy: r.ccy, fx: null, d: g.d, soort: 'onbekend', id: `${rek}|${key}|${g.dt}`, reden: `${reden} (${g.d.split('-').reverse().join('/')})` });
    }

    // -------------------------------------------------------- een IBKR/Lynx-rekening
    function rekening(rek, sts) {
      sts = [...sts].sort((a, b) => (a.van + a.tot < b.van + b.tot ? -1 : 1));
      const instr = (s, cat, sym) => (s && s.instr[cat + '|' + sym]) || (sts.find(x => x.instr[cat + '|' + sym]) || { instr: {} }).instr[cat + '|' + sym] || null;
      const zelfde = {}, canon = k => { while (zelfde[k]) k = zelfde[k]; return k; };
      for (const g of groepeerCA(sts.flatMap(s => s.ca))) if (g.bron && /\bSplit \d|(ISIN|CUSIP|Symbol|Name) Change/i.test(g.actie)) for (const r of g.rijen) if (r.doel && r.doel.id) { const a = canon('I:' + g.bron.id), b = canon('I:' + r.doel.id); if (a !== b) zelfde[a] = b; }
      const keyVan = (s, cat, sym) => { const i = instr(s, cat, sym); return i && i.id && !/Option|Future/.test(cat) ? canon('I:' + i.id) : cat + ':' + sym; };
      const sleutel = (cat, sym, id, S) => { const k = id && canon('I:' + id), z = cat + ':' + sym, i = instr(null, cat, sym); return k && S.has(k) ? k : S.has(z) || (i && !i.id) ? z : k || keyVan(null, cat, sym); };
      const verrijk = (s, o) => { const i = instr(s, o.cat, o.sym) || {}; return { ...o, key: keyVan(s, o.cat, o.sym), naam: i.naam || '', type: i.type || '' }; };

      // Gebeurtenissen per periode, zonder dubbeltelling bij overlappende statements.
      const ev = []; let gedekt = '', overlap = false; const hiaten = [];
      for (const s of sts) {
        const na = d => d > gedekt;
        if (gedekt && s.van <= gedekt) overlap = true;
        if (gedekt && s.van > dagErna(gedekt)) hiaten.push([dagErna(gedekt), dagErna(s.van, -1)]);
        s.trades.filter(t => na(t.d)).forEach(t => ev.push({ t: 'trade', ...verrijk(s, t), cu: t.bruto / Math.abs(t.q) }));
        groepeerCA(s.ca.filter(c => na(c.d))).forEach(g => ev.push(g));
        s.xfer.filter(x => na(x.d)).forEach(x => ev.push({ t: 'xfer', ...verrijk(s, x), dt: x.d + (x.q > 0 ? ' 00:00:00' : ' 23:59:59') }));
        if (s.tot > gedekt) gedekt = s.tot;
      }
      ev.forEach((e, i) => { e.i = i; }); ev.sort((a, b) => a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : a.i - b.i);

      const doe = (S, e, fase) => {
        if (e.t === 'trade') boek(rek, S, e, fase);
        else if (e.t === 'ca') corporate(rek, S, e, fase, sleutel);
        else if (e.q < 0) {                                                 // rn. 87: overdracht naar een eigen rekening is geen verwezenlijking
          const p = pos(S, e.key, e); let n = -e.q;
          while (n > MINI && p.lots.length) { const t = Math.min(n, p.lots[0].q); p.lots[0].q -= t; n -= t; if (p.lots[0].q < MINI) p.lots.shift(); }
          if (fase === 2) punt('xferuit', 'info', 'Uitgaande transfer: geen verkoop, wel uit de FIFO-reeks gehaald.', `${e.sym} (${e.d.split('-').reverse().join('/')})`);
        } else {
          const p = pos(S, e.key, e);
          p.lots.push({ q: e.q, cu: null, ccy: e.ccy, fx: null, d: e.d, soort: 'onbekend', id: `${rek}|${e.key}|${e.dt}`, reden: `binnengekomen via transfer (${e.d.split('-').reverse().join('/')})` });
        }
      };

      // Fase 1: historiek tot het fotomoment, enkel voor de gemiddelde aankoopprijs.
      const S1 = new Map(), eerste = sts[0];
      if (eerste.van <= FOTO) for (const m of eerste.mtm) if (m.q) { const o = verrijk(eerste, m); pos(S1, o.key, o).lots.push({ q: m.q, cu: null, fx: null, d: '', soort: 'onbekend', id: 'begin' }); }
      const cont25 = !hiaten.some(h => h[0] <= FOTO);
      ev.filter(e => e.d <= FOTO).forEach(e => doe(S1, e, 1));

      // Fotomoment: slotkoersen van 31/12/2025.
      const s25 = sts.find(s => s.tot === FOTO), s26 = sts.find(s => s.van === dagErna(FOTO));
      const S = new Map(), foto = [];
      if (s25) s25.open.forEach(o => foto.push({ ...verrijk(s25, o), cu: o.cu }));
      else if (s26) for (const m of s26.mtm) if (m.q) {
        const o = verrijk(s26, m), t = s26.trades.find(x => x.cat === m.cat && x.sym === m.sym) || s26.open.find(x => x.cat === m.cat && x.sym === m.sym) || s26.ca.find(x => x.oms.startsWith(m.sym + '(')) || {};
        const i = instr(s26, m.cat, m.sym) || {}, tm = t.px > 0 && t.bruto ? t.bruto / Math.abs(t.q) / t.px : t.mult || i.mult || 1;
        foto.push({ ...o, ccy: t.ccy, q: m.q, cu: m.px * (Math.abs(tm - Math.round(tm)) < 0.02 && tm > 0.5 ? Math.round(tm) : tm > 0.5 ? tm : 0.01), kost: null });
      }
      const fxFoto = ccy => {
        if (ccy === 'EUR') return 1;
        const e = koers(ccy, FOTO, FX), x = s25 && s25.fxEind, b = !x ? null : s25.basis === 'EUR' ? x[ccy] : x.EUR ? (ccy === s25.basis ? 1 : x[ccy]) / x.EUR : null;
        if (inp.fxFoto !== 'ecb' && b && (!e || Math.abs(b / e.r - 1) < 0.02)) { uit.fxBron[ccy] = { bron: 'broker', r: b, ecb: e && e.r }; return b; }
        if (e) { uit.fxBron[ccy] = { bron: 'ecb', r: e.r, ecb: e.r }; return e.r; }
        uit.vraagFx[ccy + '|' + FOTO] = 1; return null;
      };
      for (const f of foto) {
        if (!f.ccy) { punt('fotomunt', 'fout', 'Positie van 31/12/2025 zonder bekende munt: laad ook het statement van 2025.', f.sym); continue; }
        const p = pos(S, f.key, f), id = `${rek}|${f.key}`, r = fxFoto(f.ccy), hist = S1.get(f.key);
        if (f.cu === 0) punt('fotonul', 'let', 'Slotkoers nul op 31/12/2025: voor niet-genoteerde of geschorste effecten gelden aparte waarderingsregels.', f.sym);
        let h = null, bron = null, rest = null;
        if (f.q > 0 && !FUTURES.test(f.cat)) {
          // Bekend: aankopen in de geladen statements. De rest zit enkel in de kostprijs van de broker, zonder aankoopdag en met kosten.
          const lots = hist && cont25 ? hist.lots : [], hq = lots.reduce((a, l) => a + l.q, 0), past = Math.abs(hq - f.q) < 1e-3 * Math.max(1, f.q);
          const bek = past ? lots.filter(l => l.soort === 'aankoop' && l.fx != null) : [], eur = bek.reduce((a, l) => a + l.q * l.cu * l.fx, 0);
          if (past && bek.length === lots.length) { h = eur / hq; bron = 'statements'; }
          else if (f.kost) {
            rest = { eur, ccy: Math.max(0, f.kost * f.q - bek.reduce((a, l) => a + l.q * l.cu, 0)), tot: past ? dagErna(eerste.van, -1) : FOTO };
            const kr = f.ccy === 'EUR' ? 1 : D[id] >= VANAF && D[id] <= FOTO ? fxH(f.ccy, D[id]) : null;
            if (kr) { h = (eur + rest.ccy * kr) / f.q; bron = f.ccy === 'EUR' ? 'kostprijs' : 'dag'; }
          }
          if (H[id] > 0) { h = H[id]; bron = 'zelf'; }
          uit.keuze.push({ id, key: f.key, rek, sym: f.sym, naam: f.naam, q: f.q, foto: r == null ? null : f.cu * r, H: h, bron, kost: f.kost, ccy: f.ccy, rest, dag: D[id] || null });
        }
        p.lots.push({ q: f.q, cu: f.cu, ccy: f.ccy, fx: r, d: FOTO, soort: f.q > 0 ? 'foto' : 'short', H: h });
      }

      // Fase 2: vanaf 1/1/2026.
      ev.filter(e => e.d > FOTO && e.d <= eind).forEach(e => doe(S, e, 2));

      // Controles.
      const na = sts.filter(s => s.tot > FOTO), laatst = na[na.length - 1];
      const check = (naam, ok, tekst, detail) => uit.checks.push({ rek, naam, ok, tekst, detail: detail || [] });
      const over = sts.flatMap(s => s.over);
      check('Volledig ingelezen', !over.length, over.length ? 'Deze rijen zijn niet herkend.' : `${ev.filter(e => e.t === 'trade' && e.d > FOTO).length} transacties in ${jaar}, geen rij overgeslagen.`, over);
      const mis = [];
      for (const s of sts) {
        const som = {};
        for (const t of s.trades) { const k = [t.acc, t.cat, t.ccy, t.sym].join('|'), a = som[k] ??= { q: 0, b: 0, n: 0 }; a.q += t.q; a.b += FUTURES.test(t.cat) ? 0 : -Math.sign(t.q) * t.bruto; a.n++; }
        for (const x of s.sub) { const a = som[[x.acc, x.cat, x.ccy, x.sym].join('|')] || { q: 0, b: 0, n: 0 }; if (Math.abs(a.q - x.q) > 0.001 || (!FUTURES.test(x.cat) && !isNaN(x.bruto) && Math.abs(a.b - x.bruto) > 0.05 + 0.005 * a.n)) mis.push(`${x.sym} (${s.tot.slice(0, 4)})`); }
      }
      if (sts.some(s => s.sub.length)) check('Transacties sluiten aan', !mis.length, mis.length ? 'Som per effect wijkt af van de subtotalen in het statement.' : 'Aantal en opbrengst per effect kloppen met de subtotalen in het statement.', mis);
      if (laatst) {
        const eindPos = {}, naamK = {};
        laatst.open.forEach(o => { const k = keyVan(laatst, o.cat, o.sym); eindPos[k] = (eindPos[k] || 0) + o.q; naamK[k] = o.sym; });
        const v = [];
        for (const k of new Set([...S.keys(), ...Object.keys(eindPos)])) { const q = S.has(k) ? S.get(k).lots.reduce((a, l) => a + l.q, 0) : 0; if (Math.abs(q - (eindPos[k] || 0)) > 0.01) v.push(`${naamK[k] || S.get(k).sym}: berekend ${+q.toFixed(4)}, statement ${+(eindPos[k] || 0).toFixed(4)}`); }
        check('Eindposities kloppen', !v.length, v.length ? 'De berekende posities wijken af van het statement: er ontbreekt een aankoop, transfer of corporate action.' : `Alle posities per ${laatst.tot.split('-').reverse().join('/')} volgen uit de foto en de transacties.`, v);
        // Dekking: elk brokerresultaat moet een transactie of corporate action hebben.
        const gezien = new Set(ev.filter(e => e.t === 'trade').map(e => e.key)); ev.filter(e => e.t === 'ca').forEach(g => { if (g.bron) { gezien.add(canon('I:' + g.bron.id)); gezien.add(g.cat + ':' + g.bron.sym); } g.rijen.forEach(r => r.doel && gezien.add(canon('I:' + r.doel.id))); });
        const los = na.flatMap(s => s.broker.filter(b => Math.abs(b.res) > 0.005 && !gezien.has(keyVan(s, b.cat, b.sym))).map(b => `${b.sym}: ${b.res.toFixed(2)}`));
        if (na.some(s => s.broker.length)) check('Brokerresultaten gedekt', !los.length, los.length ? 'De broker toont een resultaat zonder transactie in het statement.' : 'Elk gerealiseerd resultaat van de broker heeft een transactie.', los);
        if (!overlap) for (const s of na) { for (const b of s.broker) { const o = verrijk(s, b), x = effect(o.key, o); if (s.basis === 'EUR') x.broker = (x.broker || 0) + b.res; } }
        uit.forex += na.reduce((a, s) => a + (s.basis === 'EUR' ? s.forexRes : 0), 0); uit.forexN += na.reduce((a, s) => a + s.forexN, 0);
      }
      if (s25 && s26) {
        const v = []; for (const m of s26.mtm) if (m.q) { const o = s25.open.find(x => keyVan(s25, x.cat, x.sym) === keyVan(s26, m.cat, m.sym)); if (!o) v.push(`${m.sym}: niet in het statement van 2025`); else if (o.close > 0 && Math.abs(m.px / o.close - 1) > 0.005) v.push(`${m.sym}: ${o.close} in 2025, ${m.px} in ${jaar}`); }
        check('Fotowaarden bevestigd', !v.length, v.length ? 'De slotkoers van 31/12/2025 verschilt tussen beide statements.' : 'De slotkoersen van 31/12/2025 zijn gelijk in beide statements.', v);
      }

      // Volledigheid van de periode.
      const inJaar = hiaten.filter(h => h[1] > FOTO);
      if (inJaar.length) punt('hiaat', 'fout', 'Er ontbreekt een periode tussen je statements.', inJaar.map(h => h.map(d => d.split('-').reverse().join('/')).join(' tot ')).join(', '));
      if (!na.length) punt('geen26', 'fout', `Statement van ${jaar} ontbreekt.`);
      else if (!s26 && !s25) punt('begin', 'fout', `Geen fotowaarden: laad heel 2025, of een statement van ${jaar} dat op 1 januari begint.`);
      else if (!s26) punt('begin26', 'fout', `Je statement van ${jaar} begint niet op 1 januari.`);
      if (!s25 && s26) punt('geen25', 'fout', 'Jaaroverzicht 2025 ontbreekt. De fotowaarden komen nu uit de kolom Prior Price van 2026: voorlopig cijfer.');
      if (laatst && laatst.tot < eind) punt('loopt', 'info', `Statement loopt tot ${laatst.tot.split('-').reverse().join('/')}. Latere verkopen tellen nog niet mee.`);
      if (sts.some(s => s.grants)) punt('grant', 'let', 'Er zijn aandelen toegekend (Grant Activity). De aanschaffingswaarde daarvan staat niet in de transacties.');
      if (/org|corp|llc|trust|company|partnership/i.test(sts[0].klant)) punt('vennootschap', 'fout', 'Deze rekening staat niet op naam van een natuurlijke persoon. Deze berekening geldt enkel voor privébeleggers.');

      for (const p of S.values()) if (p.lots.length) {
        const o = laatst && laatst.open.find(x => keyVan(laatst, x.cat, x.sym) === p.key);
        uit.open.push({ id: rek + '|' + p.key, rek, key: p.key, sym: p.sym, naam: p.naam, cat: p.cat, type: p.type, ccy: o ? o.ccy : p.ccy, slot: o ? o.cu : null, slotDag: laatst && laatst.tot, lots: p.lots.map(l => ({ ...l })) });
      }
      uit.rekeningen.push({ rek, klant: sts[0].klant, basis: sts[0].basis, tot: laatst ? laatst.tot : null });
    }

    // -------------------------------------------------------- lijst zonder statement, enkel voor de zelftest
    function eigenLijst(rek, rijen) {
      const S = new Map(), ev = rijen.map((r, i) => ({ ...r, i, key: 'E:' + r.eff.trim().toUpperCase(), sym: r.eff.trim(), cat: 'Eigen lijst', cu: r.px }));
      for (const f of ev.filter(e => e.soort === 'positie')) {
        const p = pos(S, f.key, f), id = `${rek}|${f.key}`, k = koers(f.ccy, FOTO, FX); if (!k) uit.vraagFx[f.ccy + '|' + FOTO] = 1;
        p.lots.push({ q: f.q, cu: f.px, ccy: f.ccy, fx: k ? k.r : null, d: FOTO, soort: 'foto', H: H[id] > 0 ? H[id] : null });
        if (!uit.keuze.some(x => x.id === id)) uit.keuze.push({ id, key: f.key, rek, sym: f.sym, naam: '', q: f.q, foto: k ? f.px * k.r : null, H: H[id] > 0 ? H[id] : null, bron: H[id] > 0 ? 'zelf' : null, kost: null, ccy: f.ccy, rest: null, dag: null });
      }
      ev.filter(e => e.soort !== 'positie' && e.d > FOTO && e.d <= eind).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : (a.soort === b.soort ? a.i - b.i : a.soort === 'aankoop' ? -1 : 1))
        .forEach(e => boek(rek, S, { ...e, dt: e.d + ' ' + String(e.i).padStart(4, '0'), q: e.soort === 'aankoop' ? e.q : -e.q, codes: [] }, 2));
      for (const p of S.values()) if (p.lots.length) uit.open.push({ id: rek + '|' + p.key, rek, key: p.key, sym: p.sym, naam: '', cat: p.cat, type: '', ccy: p.ccy, slot: null, slotDag: null, lots: p.lots.map(l => ({ ...l })) });
      uit.rekeningen.push({ rek, klant: '', basis: 'EUR', tot: null, hand: true });
    }

    const groep = (lijst, k) => { const m = new Map(); for (const x of lijst || []) { const s = k(x); if (!m.has(s)) m.set(s, []); m.get(s).push(x); } return m; };
    for (const [rek, sts] of groep(splitsAccounts(inp.st), s => s.rek)) rekening(rek, sts);
    for (const [rek, rs] of groep(inp.hand, r => r.rek || 'Eigen lijst')) eigenLijst(rek, rs);
    return afronden(uit);
  }

  /** Een geconsolideerd statement heeft een kolom Account: FIFO loopt per rekening (rn. 144). */
  function splitsAccounts(sts) {
    return (sts || []).flatMap(s => {
      const accs = [...new Set([...s.trades, ...s.open, ...s.mtm].map(x => x.acc).filter(Boolean))];
      if (accs.length < 2) return [s];
      const f = (l, a) => l.filter(x => !x.acc || x.acc === a);
      return accs.map(a => ({ ...s, rek: a, trades: f(s.trades, a), sub: f(s.sub, a), open: f(s.open, a), mtm: f(s.mtm, a), ca: f(s.ca, a), xfer: f(s.xfer, a), broker: f(s.broker, a) }));
    });
  }

  function afronden(uit) {
    const verk = new Map();
    for (const r of uit.rijen) {
      let v = verk.get(r.vid);
      if (!v) verk.set(r.vid, v = { vid: r.vid, d: r.d, sym: r.sym, key: r.key, res: 0, resH: 0, open: false });
      if (r.res == null) v.open = true; else { v.res += r.res; v.resH += r.resH; }
      let x = uit.effect.get(r.key);
      if (!x) uit.effect.set(r.key, x = { key: r.key, sym: r.sym, naam: r.naam, type: r.type, cat: r.cat, broker: null, res: 0, resH: 0, niet: 0, n: 0, open: false });
      x.n++; if (r.res == null) x.open = true; else { x.res += r.res; x.resH += r.resH; } x.niet += r.niet || 0;
    }
    const som = k => [...verk.values()].reduce((a, v) => { if (v[k] > 0) a.plus += v[k]; else a.min += v[k]; return a; }, { plus: 0, min: 0 });
    const a = som('res'), b = som('resH');
    uit.std = { ...a, netto: a.plus + a.min }; uit.met = { ...b, netto: b.plus + b.min };
    uit.verkopen = [...verk.values()];
    uit.effecten = [...uit.effect.values()].filter(x => x.n || Math.abs(x.broker || 0) > 0.005).sort((p, q) => Math.abs(q.res) - Math.abs(p.res)); delete uit.effect;
    uit.onvolledig = uit.rijen.filter(r => r.res == null).length;

    const punt = (id, ernst, tekst, extra) => uit.punten.push({ id, ernst, tekst, extra: extra || [] });
    const uniek = l => [...new Set(l)], rs = uit.rijen, eur = n => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(n);
    const vv = rs.filter(r => r.vlag === 'vervallen');
    if (vv.length) punt('vervallen', 'let', `Vervallen opties: ${eur(-vv.reduce((s, r) => s + (r.niet || 0), 0))} premie niet als minderwaarde meegerekend. De circulaire regelt dit niet uitdrukkelijk.`, uniek(vv.map(r => r.sym)));
    const vp = rs.filter(r => r.vlag === 'premie');
    if (vp.length) punt('premie', 'let', `Geschreven opties die waardeloos vervielen: ${eur(vp.reduce((s, r) => s + (r.niet || 0), 0))} premie niet als meerwaarde meegerekend, zoals ook Bolero en Saxo rekenen. De circulaire regelt dit niet uitdrukkelijk.`, uniek(vp.map(r => r.sym)));
    const uo = rs.filter(r => r.vlag === 'uitoefening');
    if (uo.length) punt('uitoef', 'let', `Uitgeoefende of toegewezen opties: ${eur(uo.reduce((s, r) => s + (r.niet || 0), 0))} aan premies niet verwerkt. De aandelen zelf tellen mee tegen de uitoefenprijs.`, uniek(uo.map(r => r.sym)));
    const sh = rs.filter(r => !r.lang && r.vlag !== 'uitoefening' && r.vlag !== 'premie' && !FUTURES.test(r.cat));
    if (sh.length) punt('short', 'let', `Geschreven opties en shortposities: ${eur(sh.reduce((s, r) => s + (r.res || 0), 0))} meegerekend als opbrengst bij openen min kost bij sluiten.`, uniek(sh.map(r => r.sym)));
    const et = rs.filter(r => (/ETF|FUND/i.test(r.type) || r.cat === 'Mutual Funds') && r.res > 0), etS = et.reduce((s, r) => s + r.res, 0);
    if (et.length) punt('reynders', 'let', `ETF's en fondsen: ${eur(etS)} winst. Belegt het fonds meer dan 10% in schuldvorderingen, dan valt dat deel onder de Reynderstaks aan 30% (hoogstens ${eur(etS * 0.3)}) en verdwijnt het uit deze berekening.`, uniek(et.map(r => r.sym)));
    const ob = rs.filter(r => /^(Bonds|Treasury)/.test(r.cat)); if (ob.length) punt('oblig', 'let', 'Obligaties: verlopen rente hoort niet in de meerwaarde. Controleer of de verkoopprijs er geen bevat.', uniek(ob.map(r => r.sym)));
    const sp = rs.filter(r => FUTURES.test(r.cat) || OPTIES.test(r.cat) || !r.lang), kort = new Set(rs.filter(r => r.soort === 'aankoop' && !OPTIES.test(r.cat) && Date.parse(r.d) - Date.parse(r.ld) <= 7 * 864e5).map(r => r.vid)).size;
    if (sp.length || kort) punt('specul', 'let', 'Speculatie: winst buiten het normaal beheer van een privévermogen kan belast worden aan 33% plus gemeentebelasting. In je lijst:', [sp.length && 'opties, futures, CFD\'s of shortposities', kort && `${kort} ${kort === 1 ? 'verkoop' : 'verkopen'} binnen een week na aankoop`].filter(Boolean));
    if (Math.abs(uit.met.netto - uit.std.netto) > 0.005) punt('keuze', 'let', 'Historische aankoopprijs: de circulaire zegt niet of je per effect kiest of voor alles samen, en ook niet of je op die keuze kunt terugkomen.');
    if (uit.forexN || Math.abs(uit.forex) > 0.005) punt('forex', 'info', `Wisselresultaat op cash telt niet mee${Math.abs(uit.forex) > 0.005 ? ` (${eur(uit.forex)} volgens de broker)` : ''}. Voorwaarde in de reparatiewet: de geldrekening dient hoofdzakelijk voor je effectenportefeuille.`);
    const inEff = new Set(rs.map(r => r.key));
    for (const v of Object.values(uit.vraagV)) if (!v.keys.some(k => inEff.has(k))) delete uit.vraagV[v.id];
    for (const k of uit.keuze) { k.winst = rs.filter(r => r.key === k.key && r.rek === k.rek && r.soort === 'foto' && r.res > 0).reduce((s, r) => s + r.res, 0); k.effect = rs.filter(r => r.key === k.key && r.rek === k.rek && r.soort === 'foto' && r.res > 0).reduce((s, r) => s + r.resH - r.res, 0);
      // Aankoopdag onbekend: kan er een dag zijn waarop de aankoopprijs in euro boven de waarde van 31/12/2025 lag? Zo niet, dan hoeft niemand iets in te vullen.
      if (k.winst > 0.005 && k.H == null && k.rest) {
        if (!dagen.length || dagen[0] > VANAF) uit.nodigVanaf = VANAF;
        else { const g = uiterste(k.ccy, k.rest.tot); if (g) { k.max = (k.rest.eur + k.rest.ccy * g.r) / k.q; k.nooit = k.max <= k.foto; } }
      }
    }
    const metKost = uit.keuze.filter(k => k.effect < -0.005 && (k.bron === 'kostprijs' || k.bron === 'dag'));
    if (metKost.length) punt('kost', 'let', 'Historische aankoopprijs uit de kostprijs van je broker. Daar zitten kosten in, dus de belasting valt iets te laag uit.', uniek(metKost.map(k => k.sym)));
    uit.vraagA = Object.values(uit.vraagA); uit.vraagV = Object.values(uit.vraagV);
    uit.vraagFx = Object.keys(uit.vraagFx).sort().map(k => ({ id: k, ccy: k.slice(0, 3), d: k.slice(4) }));
    return uit;
  }

  /** Belasting op het netto resultaat. Bij twee partners geeft elk de helft aan (rn. 15), met een eigen vrijstelling (rn. 92). */
  function belasting(netto, personen, ingehouden, jaar) {
    const R = REGELS[jaar || JAAR], n = personen || 1, deel = netto / n;
    const gebruikt = Math.min(R.vrij, Math.max(0, deel)), basis = Math.max(0, deel - R.vrij);
    const tax = Math.round(basis * R.tarief * 100) / 100;
    return { netto, personen: n, deel, vrij: R.vrij * n, gebruikt: gebruikt * n, ruimte: (R.vrij - gebruikt) * n, basis: basis * n, tax: tax * n, saldo: tax * n - (ingehouden || 0), over: Math.max(0, R.schijf - gebruikt), verlies: Math.min(0, netto) };
  }

  /** Wat als: q stuks van een open positie verkopen tegen prijs px (per stuk, handelsmunt). */
  function simuleer(o, q, px, r, d) {
    let rest = q, res = 0, resH = 0, tekort = false;
    for (const l of o.lots) {
      if (rest <= MINI) break;
      if (l.q <= 0) return null;
      const t = Math.min(rest, l.q), b = l.soort === 'onbekend' || l.fx == null ? null : l.cu * l.fx;
      if (b == null) { tekort = true; rest -= t; continue; }
      const w = FUTURES.test(o.cat) ? t * (px - l.cu) * r : t * (px * r - b);
      res += w; resH += w > 0 && l.soort === 'foto' && l.H > b && (d || FOTO) <= KEUZE_TOT ? Math.max(0, t * (px * r - l.H)) : w; rest -= t;
    }
    return { res, resH, tekort, teveel: rest > MINI };
  }

  /** Kleinste aantal stuks waarvan de verkoop het resultaat met minstens `doel` euro verlaagt.
      Loopt de lots af in FIFO-volgorde: een ouder lot met winst moet dus eerst mee.
      Geeft { n, res } terug, of met tekort:true het aantal dat het grootste verlies oplevert als de positie niet volstaat. */
  function nodig(o, doel, px, r, hist, d) {
    if (!(doel > 0.005)) return { n: 0, res: 0 };
    const tot = o.lots.reduce((a, l) => a + l.q, 0), stap = o.cat === 'Crypto' || tot < 1 ? 1e-4 : 1;
    const waarde = n => { const x = simuleer(o, n, px, r, d); return !x || x.tekort ? null : hist ? x.resH : x.res; };
    const heel = n => Math.min(tot, +(Math.ceil(n / stap - 1e-9) * stap).toFixed(4));
    if (waarde(tot) == null) return null;
    let n0 = 0, s = 0, laag = { n: 0, res: 0 };
    for (const l of o.lots) {
      const eind = waarde(n0 + l.q), per = (eind - s) / l.q;
      if (per < 0 && eind <= -doel + 1e-9) {
        let n = heel(n0 + (doel + s) / -per); while (waarde(n) > -doel + 1e-6 && n < tot) n = heel(n + stap);
        return { n, res: waarde(n) };
      }
      n0 += l.q; s = eind; if (s < laag.res - 1e-9) laag = { n: n0, res: s };
    }
    return { ...laag, tekort: true };
  }

  /** Cijfervoorbeelden uit circulaire 2026/C/74, door dezelfde functies berekend als de rest. */
  function zelftest() {
    const T = (rn, wat, verwacht, inp, veld = 'std') => { const u = bereken(inp), x = u[veld].netto; return { rn, wat, verwacht, uitkomst: Math.round(x * 100) / 100, ok: !u.onvolledig && Math.abs(x - verwacht) < 0.005 }; };
    const h = (soort, d, q, px, ccy = 'EUR') => ({ rek: 'test', eff: 'X', soort, d, q, px, ccy }), id = 'test|E:X';
    return [
      T('129', 'vreemde munt', -30, { hand: [h('aankoop', '2026-03-02', 10, 100, 'USD'), h('verkoop', '2026-09-01', 10, 110, 'USD')], FX: { 'USD|2026-03-02': 1 / 0.8, 'USD|2026-09-01': 1 / 0.7 } }),
      T('144', 'FIFO', 1750, { jaar: 2028, hand: [h('aankoop', '2026-03-02', 10, 100), h('aankoop', '2027-03-02', 20, 150), h('verkoop', '2028-03-02', 25, 200)] }),
      T('156', 'fotowaarde', 30, { hand: [h('positie', FOTO, 1, 120), h('verkoop', '2026-05-04', 1, 150)] }),
      T('167', 'keuze historische waarde', 0, { jaar: 2029, H: { [id]: 14.5 }, hand: [h('positie', FOTO, 1, 5), h('verkoop', '2029-12-07', 1, 13.5)] }, 'met'),
      T('167', 'keuze vervallen na 2030', 8.5, { jaar: 2031, H: { [id]: 14.5 }, hand: [h('positie', FOTO, 1, 5), h('verkoop', '2031-12-07', 1, 13.5)] }, 'met'),
      T('176', 'minderwaarde tegenover de foto', -10000, { H: { [id]: 1.38 }, hand: [h('positie', FOTO, 100000, 2.05), h('verkoop', '2026-06-01', 100000, 1.95)] }, 'met'),
      T('176', 'gemiddelde aankoopwaarde', 50, { jaar: 2030, H: { [id]: 208 }, hand: [h('positie', FOTO, 25, 200), h('verkoop', '2030-06-03', 25, 210)] }, 'met'),
      T('176', 'verkoop over meerdere lots', 1900, { hand: [h('positie', FOTO, 10, 150), h('aankoop', '2026-02-02', 20, 140), h('aankoop', '2026-03-02', 60, 200), h('aankoop', '2026-04-01', 50, 210), h('verkoop', '2026-07-01', 140, 205)] }),
    ];
  }

  const api = { JAAR, FOTO, REGELS, num, getal, csv, periode, datumIn, leesStatement, laadKoersen, koers, uiterste, bereken, belasting, simuleer, nodig, zelftest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Kern = api;
})(typeof self !== 'undefined' ? self : this);
