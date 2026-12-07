// Inwentaryzacja magazynu GR (Grażynka).
// Teraz: Grażynka liczy na kartce (arkusz do druku), Darius wpisuje ilości w pełnym Stoisku (Sklep → Inwentaryzacja).
// Stan księgowy liczony na dzień spisu (import stanów z Subiekta + ruchy z aplikacji po imporcie), pliki EPP PW/RW z datą spisu.
// Tryb Grażynki (zakładka „Liczenie”) zostaje w kodzie, wyłączony flagą LICZENIE_U_GRAZYNKI w konfiguracja.js.
// Grażynka (tryb prosty): lista produktów z podpowiedzią „powinno być”; „Zgadza się” albo wpisana liczba; postęp w telefonie.
// Pozycje (JSON): [{ s: symbol, n: nazwa, imp: stan z importu, sys: stan księgowy (na dzień spisu), p: policzono }]

import { $, esc, liczba, liczbaNaTekst, uuid, toast, okno, normalizuj, bezSkoku, dataLok, kwotaTxt, num } from './util.js';
import { dane } from './dane.js';
import { trybProsty, nazwaUzytkownika, ustawienia } from './api.js';
import { KATEGORIE } from './prosty.js';
import { naCp1250, trescEppMM, FIRMA_INCO } from './epp.js';
import * as sync from './sync.js';

const KLUCZ = 'or-stoisko-inwentaryzacja';
const MAG = 'GR';
const n0 = v => { const n = Number(v); return isFinite(n) ? n : 0; };
const teraz = () => { const t = new Date(); const p = n => String(n).padStart(2, '0'); return `${dataLok(t)} ${p(t.getHours())}:${p(t.getMinutes())}`; };
const pozycjeZ = z => { try { const p = JSON.parse(z.pozycje || '[]'); return Array.isArray(p) ? p : []; } catch { return []; } };
const KAT = [...KATEGORIE, ['inne', 'Inne']];
const katPozycji = w => (KATEGORIE.some(([k]) => k === w.kategoria) ? w.kategoria : 'inne');

/** Do zrobienia: Grażynka – prośba o ponowne liczenie; Darius – policzone do zatwierdzenia. */
export const ileInwentaryzacji = () => (trybProsty()
  ? dane.inwentaryzacje.filter(z => z.status === 'ponownie').length
  : dane.inwentaryzacje.filter(z => z.status === 'policzone').length);

function nowyNumer() {
  const rok = new Date().getFullYear();
  const max = dane.inwentaryzacje.map(z => /^INW-(\d{4})-(\d+)$/.exec(String(z.numer || ''))).filter(m => m && Number(m[1]) === rok)
    .reduce((a, m) => Math.max(a, Number(m[2])), 0);
  return `INW-${rok}-${String(max + 1).padStart(4, '0')}`;
}

// ═════════════════════════ Grażynka ═════════════════════════

let g = (() => { try { return JSON.parse(localStorage.getItem(KLUCZ) || 'null'); } catch { return null; } })();
// g: { id, numer, start, poz: { symbol: { n, sys, p } }, kolejnosc: [symbol], kategoria, szukaj, tylkoNie, krok: 'lista'|'sprawdz', blad }
const zachowaj = () => { try { if (g) localStorage.setItem(KLUCZ, JSON.stringify({ ...g, blad: '' })); else localStorage.removeItem(KLUCZ); } catch { /* bez znaczenia */ } };
let wyslane = null;   // numer po wysłaniu (ekran „gotowe”)

function rozpocznij(zPonownej) {
  const poz = {};
  if (zPonownej) {
    pozycjeZ(zPonownej).forEach(x => { poz[x.s] = { n: x.n, sys: n0(x.sys), p: x.p === '' || x.p == null ? null : n0(x.p) }; });
  } else {
    dane.cennik.filter(w => w.stanGr != null && w.stanGr > 0).forEach(w => { poz[w.symbol] = { n: w.nazwa, sys: w.stanGr, p: null }; });
  }
  g = { id: zPonownej ? zPonownej.id : 'inw-' + dataLok().replace(/-/g, '') + '-' + uuid().slice(0, 6), numer: zPonownej ? zPonownej.numer : nowyNumer(),
    start: zPonownej ? zPonownej.data : teraz(), poz, kategoria: KAT[0][0], szukaj: '', tylkoNie: false, krok: 'lista', blad: '' };
  wyslane = null;
  zachowaj();
}

const policzone = () => Object.values(g.poz).filter(x => x.p !== null).length;
const wszystkie = () => Object.keys(g.poz).length;

function produktyDoListy() {
  const slowa = normalizuj(g.szukaj).split(/\s+/).filter(Boolean);
  return dane.produkty.map(pr => ({ pr, w: pr.warianty.filter(w => g.poz[w.symbol]
    && (!g.tylkoNie || g.poz[w.symbol].p === null)) }))
    .filter(({ pr, w }) => w.length && (slowa.length ? slowa.every(s => pr.szukaj.includes(s)) : katPozycji(w[0]) === g.kategoria))
    .sort((a, b) => a.pr.produkt.localeCompare(b.pr.produkt, 'pl'));
}

/** Produkty spoza listy (system ma 0, a na półce są) – do dodania przy wyszukiwaniu. */
function spozaListy() {
  const slowa = normalizuj(g.szukaj).split(/\s+/).filter(Boolean);
  if (!slowa.length) return [];
  return dane.cennik.filter(w => !g.poz[w.symbol] && /INCO/.test(w.podmioty || 'INCO') && slowa.every(s => normalizuj(w.nazwa + ' ' + w.symbol).includes(s))).slice(0, 8);
}

function htmlWiersza(w) {
  const x = g.poz[w.symbol];
  const rozn = x.p === null ? null : x.p - x.sys;
  return `<li class="inw-war${x.p === null ? '' : rozn === 0 ? ' ok' : ' inaczej'}" data-s="${esc(w.symbol)}">
    <div class="inw-w-gora"><span class="inw-w-nazwa">${esc(w.wariant || w.nazwa)}</span>
      <span class="inw-powinno">powinno być: <b>${esc(liczbaNaTekst(x.sys))}</b></span></div>
    <div class="inw-w-dol">
      ${x.p === null ? '<button type="button" class="inw-zgadza" data-akcja="zgadza">✓ Zgadza się</button>'
        : `<span class="inw-wynik ${rozn === 0 ? 'ok' : rozn < 0 ? 'minus' : 'plus'}">${rozn === 0 ? '✓ zgadza się' : (rozn > 0 ? '+' : '−') + esc(liczbaNaTekst(Math.abs(rozn)))}</span>`}
      <span class="inw-licz">
        <button type="button" class="pr-okragly maly-okr" data-akcja="minus" aria-label="Mniej">−</button>
        <input class="inw-pole" data-pole="ile" inputmode="numeric" value="${x.p === null ? '' : esc(liczbaNaTekst(x.p))}" placeholder="—" aria-label="Policzono" autocomplete="off">
        <button type="button" class="pr-okragly maly-okr" data-akcja="plus" aria-label="Więcej">+</button>
      </span>
    </div>
  </li>`;
}

function htmlListy() {
  if (!g.szukaj && !Object.entries(g.poz).some(([s]) => { const w = dane.cennik.find(c => c.symbol === s); return w && katPozycji(w) === g.kategoria; })) {
    const pierwsza = KAT.find(([k]) => Object.keys(g.poz).some(s => { const w = dane.cennik.find(c => c.symbol === s); return w && katPozycji(w) === k; }));
    if (pierwsza) g.kategoria = pierwsza[0];
  }
  const lista = produktyDoListy();
  const ile = k => Object.entries(g.poz).filter(([s]) => { const w = dane.cennik.find(c => c.symbol === s); return w && katPozycji(w) === k; });
  const procent = Math.round((policzone() / Math.max(1, wszystkie())) * 100);
  const extra = spozaListy();
  return `
    <div class="inw-pasek"><div>Policzone: <b>${policzone()} z ${wszystkie()}</b> pozycji</div>
      <div class="inw-postep"><i style="width:${procent}%"></i></div>
      <small>Możesz przerwać i wrócić – liczenie zapisuje się w telefonie.</small></div>
    <div class="pr-przyklejone">
      <div class="pr-kategorie">${KAT.filter(([k]) => ile(k).length).map(([k, e]) => { const l = ile(k); return `<button type="button" class="pr-kat" data-akcja="kategoria" data-v="${esc(k)}" aria-pressed="${!g.szukaj && g.kategoria === k}">${esc(e)} <small>${l.filter(([, x]) => x.p !== null).length}/${l.length}</small></button>`; }).join('')}</div>
      <label class="pr-szukaj"><span class="sr">Szukaj</span><input type="search" data-pole="szukaj" value="${esc(g.szukaj)}" placeholder="🔍 Szukaj po nazwie" autocomplete="off"></label>
    </div>
    <label class="pr-przelacznik"><input type="checkbox" data-pole="tylkoNie" ${g.tylkoNie ? 'checked' : ''}> Pokaż tylko jeszcze niepoliczone</label>
    <ul class="inw-produkty">${lista.map(({ pr, w }) => `<li class="inw-produkt"><b class="inw-p-nazwa">${esc(pr.produkt)}</b>
      <ul class="inw-warianty">${w.map(htmlWiersza).join('')}</ul></li>`).join('')
      || `<li class="pr-pusto">${g.tylkoNie ? 'Wszystko w tej grupie policzone ✓' : 'Nic nie znaleziono na liście.'}</li>`}</ul>
    ${extra.length ? `<div class="inw-extra"><h2>Jest na półce, a nie ma na liście?</h2><p class="pr-podp">System ma 0 sztuk. Dotknij, żeby dodać do liczenia.</p>
      ${extra.map(w => `<button type="button" class="pr-drugi" data-akcja="dodaj" data-v="${esc(w.symbol)}">+ ${esc(w.nazwa)}</button>`).join('')}</div>` : ''}`;
}

function htmlSprawdzenia() {
  const poz = Object.entries(g.poz);
  const nie = poz.filter(([, x]) => x.p === null);
  const rozne = poz.filter(([, x]) => x.p !== null && x.p !== x.sys).sort((a, b) => a[1].n.localeCompare(b[1].n, 'pl'));
  return `
    <div class="inw-podsum"><div><b>${poz.length - nie.length}</b>policzone</div><div><b>${nie.length}</b>niepoliczone</div><div><b>${rozne.length}</b>inaczej niż w systemie</div></div>
    ${nie.length ? `<div class="inw-uwaga">${nie.length} ${nie.length === 1 ? 'pozycja nie jest policzona' : 'pozycji nie jest policzonych'}. Policz je albo dotknij „Nie ma (0)”.</div>
      <ul class="inw-lista-roz">${nie.map(([s, x]) => `<li data-s="${esc(s)}"><span>${esc(x.n)}<small>powinno być ${esc(liczbaNaTekst(x.sys))}</small></span>
        <span class="inw-akcje"><button type="button" class="pr-drugi maly-pr" data-akcja="zgadza">✓ ${esc(liczbaNaTekst(x.sys))}</button><button type="button" class="pr-drugi maly-pr" data-akcja="zero">Nie ma (0)</button></span></li>`).join('')}</ul>` : '<div class="inw-uwaga ok">Wszystko policzone ✓</div>'}
    ${rozne.length ? `<h2>Inaczej niż w systemie</h2><p class="pr-podp">Warto przeliczyć jeszcze raz. Popraw liczbę przyciskami.</p>
      <ul class="inw-lista-roz">${rozne.map(([s, x]) => `<li data-s="${esc(s)}"><span>${esc(x.n)}<small>w systemie ${esc(liczbaNaTekst(x.sys))}</small></span>
        <span class="inw-licz"><button type="button" class="pr-okragly maly-okr" data-akcja="minus">−</button>
          <b class="inw-wynik ${x.p < x.sys ? 'minus' : 'plus'}">${esc(liczbaNaTekst(x.p))} (${x.p > x.sys ? '+' : '−'}${esc(liczbaNaTekst(Math.abs(x.p - x.sys)))})</b>
          <button type="button" class="pr-okragly maly-okr" data-akcja="plus">+</button></span></li>`).join('')}</ul>` : ''}
    <label class="pr-pole"><span>Uwagi dla Dariusa (nie trzeba)</span><textarea data-pole="uwagi" rows="2" placeholder="np. dwa opakowania uszkodzone">${esc(g.uwagi || '')}</textarea></label>`;
}

function renderProsty() {
  const ponownie = dane.inwentaryzacje.find(z => z.status === 'ponownie' && (z.magazyn || MAG) === MAG);
  if (wyslane) {
    $('#widok').innerHTML = `<section class="ekran prosty-ekran inw-ekran"><div class="pr-gotowe">
      <div class="pr-ok">✓</div><h1>Wysłane do Dariusa</h1>
      <p>Inwentaryzacja ${esc(wyslane)}</p>
      <p class="pr-info">Darius sprawdzi i zatwierdzi. Jeśli coś trzeba policzyć jeszcze raz, zobaczysz to w tej zakładce.</p>
      <button type="button" class="pr-glowny" data-akcja="koniec">OK</button></div></section>`;
    return;
  }
  if (!g) {
    const ostatnie = dane.inwentaryzacje.filter(z => (z.magazyn || MAG) === MAG).slice(0, 5);
    $('#widok').innerHTML = `<section class="ekran prosty-ekran inw-ekran">
      <h1 class="pr-tytul">Inwentaryzacja</h1>
      ${ponownie ? `<div class="inw-uwaga">Darius prosi o ponowne policzenie (${esc(ponownie.numer || '')}).${ponownie.odpowiedz ? ` <b>${esc(ponownie.odpowiedz)}</b>` : ''}</div>
        <button type="button" class="pr-glowny" data-akcja="ponownie">Policz ponownie</button>`
        : `<p class="pr-info">Na koniec miesiąca policz wszystko, co masz na półkach. Przy każdym produkcie zobaczysz, ile powinno być – jeśli się zgadza, wystarczy dotknąć „✓ Zgadza się”.</p>
        <button type="button" class="pr-glowny" data-akcja="start">Rozpocznij liczenie</button>`}
      ${ostatnie.length ? `<h2 class="wy-pod">Poprzednie</h2><ul class="pz-zgloszenia">${ostatnie.map(z => `<li><div class="wy-gora"><b>${esc(z.numer || '')}</b>
        <span class="pz-status">${esc({ policzone: 'Wysłane do Dariusa', zatwierdzone: 'Zatwierdzone', ponownie: 'Do ponownego liczenia' }[z.status] || z.status)}</span></div>
        <p class="pr-podp">${esc(String(z.data || '').slice(0, 10))}</p></li>`).join('')}</ul>` : ''}
    </section>`;
    return;
  }
  $('#widok').innerHTML = `<section class="ekran prosty-ekran inw-ekran">
    <h1 class="pr-tytul">${g.krok === 'lista' ? 'Inwentaryzacja – liczenie' : 'Sprawdź przed wysłaniem'}</h1>
    <div class="pr-blad" id="pr-blad" role="alert" ${g.blad ? '' : 'hidden'}>${esc(g.blad || '')}</div>
    ${g.krok === 'lista' ? htmlListy() : htmlSprawdzenia()}
    <div class="pr-dol">
      ${g.krok === 'lista' ? '<button type="button" class="pr-wstecz" data-akcja="przerwij">Przerwij</button><button type="button" class="pr-dalej" data-akcja="dalej">Dalej → sprawdź</button>'
        : '<button type="button" class="pr-wstecz" data-akcja="wstecz">← Wróć</button><button type="button" class="pr-dalej" data-akcja="wyslij">✓ Zakończ i wyślij</button>'}
    </div>
  </section>`;
}

function odswiezWiersz() { bezSkoku(renderProsty); }

async function wyslij(b) {
  const nie = Object.values(g.poz).filter(x => x.p === null).length;
  if (nie) { g.blad = `Zostało ${nie} niepoliczonych pozycji – policz je albo dotknij „Nie ma (0)”.`; bezSkoku(renderProsty); $('#pr-blad')?.scrollIntoView({ block: 'center' }); return; }
  b.disabled = true; b.textContent = 'Wysyłam…';
  try {
    const pozycje = Object.entries(g.poz).map(([s, x]) => ({ s, n: x.n, sys: x.sys, p: x.p }));
    await sync.zapisz([{ karta: 'ZAPOTRZEBOWANIA', wiersze: [{ id: g.id, typ: 'inwentaryzacja', numer: g.numer, data: g.start, osoba: nazwaUzytkownika() || 'Grażynka',
      magazyn: MAG, status: 'policzone', sprawdzono: teraz(), uwagi: String(g.uwagi || '').trim(), odpowiedz: '', pozycje: JSON.stringify(pozycje) }] }]);
    const { wczytaj } = await import('./dane.js');
    await wczytaj();
    wyslane = g.numer;
    g = null; zachowaj();
    window.scrollTo(0, 0);
    renderProsty();
  } catch (err) {
    b.disabled = false; b.textContent = '✓ Zakończ i wyślij';
    g.blad = 'Nie udało się wysłać: ' + (err?.message || err) + '. Spróbuj jeszcze raz.'; bezSkoku(renderProsty);
  }
}

async function klikProsty(e) {
  const b = e.target.closest('[data-akcja]');
  if (!b) return;
  const a = b.dataset.akcja;
  if (a === 'koniec') { wyslane = null; renderProsty(); return; }
  if (a === 'start') { rozpocznij(null); renderProsty(); return; }
  if (a === 'ponownie') { rozpocznij(dane.inwentaryzacje.find(z => z.status === 'ponownie')); renderProsty(); return; }
  if (!g) return;
  const s = b.closest('[data-s]')?.dataset.s;
  const x = s ? g.poz[s] : null;
  if (a === 'kategoria') { g.kategoria = b.dataset.v; g.szukaj = ''; }
  else if (a === 'zgadza' && x) { x.p = x.sys; }
  else if (a === 'zero' && x) { x.p = 0; }
  else if ((a === 'plus' || a === 'minus') && x) { x.p = Math.max(0, (x.p === null ? x.sys : x.p) + (a === 'plus' ? 1 : -1)); }
  else if (a === 'dodaj') {
    const w = dane.cennik.find(c => c.symbol === b.dataset.v);
    if (w) { g.poz[w.symbol] = { n: w.nazwa, sys: 0, p: null }; toast(`Dodano: ${w.nazwa}. Wpisz, ile jest.`, 'ok'); }
  } else if (a === 'dalej') { g.krok = 'sprawdz'; g.blad = ''; window.scrollTo(0, 0); }
  else if (a === 'wstecz') { g.krok = 'lista'; g.blad = ''; window.scrollTo(0, 0); }
  else if (a === 'przerwij') { zachowaj(); toast('Liczenie zapisane – wrócisz do niego w tej zakładce.', 'ok', 5000); location.hash = '#prosty'; return; }
  else if (a === 'wyslij') { await wyslij(b); return; }
  else return;
  zachowaj();
  if (g.krok === 'lista' && s && x) odswiezWiersz(s); else bezSkoku(renderProsty);
}

function wejscieProste(e) {
  if (!g) return;
  const pole = e.target.dataset.pole;
  if (pole === 'szukaj') { g.szukaj = e.target.value; zachowaj(); const ul = $('.inw-produkty'); if (ul) { bezSkoku(renderProsty); const i = $('[data-pole="szukaj"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } } return; }
  if (pole === 'tylkoNie') { g.tylkoNie = e.target.checked; zachowaj(); bezSkoku(renderProsty); return; }
  if (pole === 'uwagi') { g.uwagi = e.target.value; zachowaj(); return; }
  if (pole === 'ile') {
    const s = e.target.closest('[data-s]')?.dataset.s;
    const x = g.poz[s];
    if (!x) return;
    const t = e.target.value.trim();
    const n = liczba(t);
    x.p = t === '' ? null : (isFinite(n) && n >= 0 ? n : x.p);
    zachowaj();
  }
}

function zmianaProsta(e) {
  if (e.target.dataset.pole === 'ile') { const s = e.target.closest('[data-s]')?.dataset.s; if (s) odswiezWiersz(s); }
  else if (e.target.dataset.pole === 'tylkoNie') wejscieProste(e);
}

// ═════════════════════════ Darius ═════════════════════════
// Inwentaryzacja „z kartki” (wzór: Subiekt GT – arkusz spisu z natury, stan księgowy na dzień spisu, różnice → PW/RW):
//  1. Nowa inwentaryzacja: data i godzina spisu (stan na dzień) oraz data importu stanów z Subiekta do arkusza Magazyn.
//  2. Arkusz do liczenia do druku – bez stanów (liczy się „na ślepo”), w tej samej kolejności co ekran wpisywania.
//  3. Stan księgowy na dzień spisu = stan z importu + ruchy z aplikacji po imporcie, do chwili spisu:
//     sprzedaż z magazynu GR, której nie było jeszcze w Subiekcie przy imporcie, i przesunięcia MM. Każdy ruch można odznaczyć.
//  4. Wpisanie policzonych ilości → różnice → zatwierdzenie → pliki EPP PW (nadwyżki) i RW (braki) z datą spisu.
// Zapis: ZAPOTRZEBOWANIA, typ „inwentaryzacja”, statusy: w toku → zatwierdzone (stare: policzone, ponownie – od Grażynki).
// Kolumny: data_spisu („RRRR-MM-DD GG:MM”), stany_z (import stanów), ruchy (JSON [{ id, rodzaj, data, opis, poz: { symbol: ±ilość }, uw }]),
// pozycje (JSON [{ s, n, imp: stan z importu, sys: stan księgowy na dzień spisu, p: policzono }]).

const stan = { otwarta: '', ed: null, nowa: false, szukaj: '', filtr: 'wszystkie', daty: false, dodaj: '' };
const ETYKIETY = { 'w toku': 'W toku', policzone: 'Do zatwierdzenia', zatwierdzone: 'Zatwierdzone', ponownie: 'Do ponownego liczenia', anulowane: 'Anulowane' };
const KOPIA = 'or-stoisko-inw-darius';

/** Czas w ms z „RRRR-MM-DD GG:MM” (czas lokalny) albo ISO ze strefą (np. epp_eksport zamówień). */
function czasMs(s) {
  const t = String(s || '').trim();
  if (!t) return NaN;
  if (/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(t)) return Date.parse(t);
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?/.exec(t);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime() : NaN;
}
const naPole = s => { const m = /^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d))?/.exec(String(s || '')); return m ? `${m[1]}T${m[2] || '00:00'}` : ''; };
const zPola = v => String(v || '').replace('T', ' ').slice(0, 16);
const dzienTxt = s => { const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d:\d\d))?/.exec(String(s || '')); return m ? `${m[3]}.${m[2]}.${m[1]}${m[4] ? ' ' + m[4] : ''}` : ''; };
const zGr = z => String(z.magazyn || '').toUpperCase().startsWith(MAG);
const wariantZ = s => dane.cennik.find(c => c.symbol === s);
const usluga = w => /us[lł]ug/i.test(String(w?.rodzaj || ''));
const kolejnoscKat = w => { const i = KAT.findIndex(([k]) => k === katPozycji(w || {})); return i < 0 ? KAT.length : i; };
const sortuj = (a, b) => kolejnoscKat(a.w) - kolejnoscKat(b.w) || String(a.n).localeCompare(String(b.n), 'pl');

/**
 * Ruchy magazynu GR po imporcie stanów z Subiekta (stanyZ) do chwili spisu (dataSpisu).
 * Sprzedaż: zamówienia z magazynu GR z datą ≤ dzień spisu (w dniu spisu – wpisane przed godziną spisu, późniejsze są
 * na liście, ale odznaczone), pomijane te wysłane do Subiekta (EPP) przed importem stanów. MM: zatwierdzone, do/z GR.
 */
function ruchyPoImporcie(stanyZ, dataSpisu, poprzednie = []) {
  const odMs = czasMs(stanyZ), doMs = czasMs(dataSpisu), dzien = String(dataSpisu).slice(0, 10);
  const juzWSubiekcie = eksport => { const t = czasMs(eksport); return isFinite(t) && isFinite(odMs) && t <= odMs; };
  const zaznaczenie = new Map(poprzednie.map(r => [r.id, r.uw !== false]));
  const wynik = [];
  dane.zamowienia.forEach(z => {
    if (!zGr(z) || /anul|usuni/i.test(String(z.status || ''))) return;
    const d = String(z.data || '').slice(0, 10);
    if (!d || d > dzien || juzWSubiekcie(z.epp_eksport)) return;
    const poz = {};
    dane.pozycje.filter(p => p.zamowienie_id === z.id && p.symbol && !String(p.status || '').startsWith('usuni')).forEach(p => {
      const s = String(p.symbol);
      if (usluga(wariantZ(s)) || /^TRAN$/i.test(s)) return;
      poz[s] = (poz[s] || 0) - num(p.ilosc);
    });
    if (!Object.keys(poz).length) return;
    const poSpisie = d === dzien && czasMs(z.utworzono) > doMs;
    const szt = -Object.values(poz).reduce((a, q) => a + q, 0);
    wynik.push({ id: z.id, rodzaj: 'sprzedaz', data: d, opis: `sprzedaż ${liczbaNaTekst(szt)} szt.${z.typ === 'wysylka' ? ' (wysyłka)' : ''}${poSpisie ? ` · wpisane ${String(z.utworzono).slice(11, 16)}, po spisie` : ''}`,
      poz, uw: zaznaczenie.has(z.id) ? zaznaczenie.get(z.id) : !poSpisie });
  });
  dane.zapotrzebowania.filter(m => m.status === 'zatwierdzone' && ((m.magazyn || 'GR') === MAG || m.mag_z === MAG)).forEach(m => {
    const doGr = (m.magazyn || 'GR') === MAG;
    const kiedy = doGr ? (m.sprawdzono || m.przygotowano || m.zatwierdzono) : (m.przygotowano || m.zatwierdzono);
    if (czasMs(kiedy) > doMs || juzWSubiekcie(m.epp_eksport || m.zatwierdzono)) return;
    const poz = {};
    pozycjeZ(m).forEach(x => {
      if (!x.symbol) return;
      const ile = x.otrzymano !== '' && x.otrzymano != null ? n0(x.otrzymano) : n0(x.wydano);
      if (ile) poz[x.symbol] = (poz[x.symbol] || 0) + (doGr ? ile : -ile);
    });
    if (!Object.keys(poz).length) return;
    const szt = Object.values(poz).reduce((a, q) => a + Math.abs(q), 0);
    const id = m.numer || m.id;
    wynik.push({ id, rodzaj: 'mm', data: String(kiedy).slice(0, 10), opis: `przesunięcie ${m.mag_z || 'INC'} → ${m.magazyn || 'GR'} · ${liczbaNaTekst(szt)} szt.`,
      poz, uw: zaznaczenie.has(id) ? zaznaczenie.get(id) : true });
  });
  return wynik.sort((a, b) => a.data.localeCompare(b.data) || a.id.localeCompare(b.id));
}

/** Rekord z arkusza → stan edycji (stare inwentaryzacje od Grażynki: stan z importu = sys, bez ruchów). */
function spisZ(z) {
  let ruchy = [];
  try { ruchy = JSON.parse(z.ruchy || '[]'); } catch { /* brak */ }
  return { id: z.id, numer: z.numer, status: z.status || 'w toku', osoba: z.osoba || '', uwagi: z.uwagi || '', data: z.data || '',
    dataSpisu: z.data_spisu || z.sprawdzono || String(z.data || '').slice(0, 16), stanyZ: z.stany_z || '', zatwierdzono: z.zatwierdzono || '',
    ruchy: Array.isArray(ruchy) ? ruchy : [],
    poz: pozycjeZ(z).map(x => ({ s: x.s, n: x.n, imp: n0(x.imp ?? x.sys), p: x.p === '' || x.p == null ? null : n0(x.p) })) };
}

function wyliczenia(sp) {
  const ruch = {};
  sp.ruchy.filter(r => r.uw !== false).forEach(r => Object.entries(r.poz || {}).forEach(([s, q]) => { ruch[s] = (ruch[s] || 0) + n0(q); }));
  const poz = sp.poz.map(x => {
    const w = wariantZ(x.s) || {};
    const r = ruch[x.s] || 0;
    const sys = n0(x.imp) + r;
    const rozn = x.p === null ? null : x.p - sys;
    return { ...x, w, ruch: r, sys, rozn, cena: n0(w.cena), wartosc: (rozn || 0) * n0(w.cena) };
  }).sort(sortuj);
  const rozne = poz.filter(x => x.rozn);
  return { poz, rozne, nadwyzki: rozne.filter(x => x.rozn > 0), braki: rozne.filter(x => x.rozn < 0), niepoliczone: poz.filter(x => x.p === null),
    suma: rozne.reduce((a, x) => a + x.rozn, 0), wartosc: rozne.reduce((a, x) => a + x.wartosc, 0) };
}

/** Wiersz do zapisu w ZAPOTRZEBOWANIA. */
function doZapisu(sp, zmiany = {}) {
  const r = wyliczenia(sp);
  return { id: sp.id, typ: 'inwentaryzacja', numer: sp.numer, data: sp.data, osoba: sp.osoba, magazyn: MAG, status: sp.status, uwagi: sp.uwagi,
    data_spisu: sp.dataSpisu, stany_z: sp.stanyZ, ruchy: JSON.stringify(sp.ruchy), zatwierdzono: sp.zatwierdzono,
    pozycje: JSON.stringify(r.poz.map(x => ({ s: x.s, n: x.n, imp: x.imp, sys: x.sys, p: x.p === null ? '' : x.p }))), ...zmiany };
}

const kopia = () => { try { if (stan.ed && stan.ed.status !== 'zatwierdzone') localStorage.setItem(KOPIA, JSON.stringify(stan.ed)); } catch { /* bez znaczenia */ } };
let zegarZapisu = 0;
function zapiszPozniej() {
  kopia();
  clearTimeout(zegarZapisu);
  zegarZapisu = setTimeout(() => { if (stan.ed && stan.ed.status !== 'zatwierdzone') zapisz(doZapisu(stan.ed), false).catch(() => {}); }, 2500);
}

async function zapisz(w, przeladuj = true) {
  await sync.zapisz([{ karta: 'ZAPOTRZEBOWANIA', wiersze: [w] }]);
  if (przeladuj) { const { wczytaj } = await import('./dane.js'); await wczytaj(); }
}

/** Dodaje wiersze dla produktów z ruchów, których nie ma na liście (np. nowy towar przyjęty MM). */
function uzupelnijPozycje(sp) {
  const jest = new Set(sp.poz.map(x => x.s));
  sp.ruchy.forEach(r => Object.keys(r.poz || {}).forEach(s => {
    if (jest.has(s)) return;
    const w = wariantZ(s);
    sp.poz.push({ s, n: w?.nazwa || s, imp: n0(w?.stanGr), p: null });
    jest.add(s);
  }));
}

function nowaInwentaryzacja(f) {
  const dataSpisu = zPola(f.data_spisu.value), stanyZ = zPola(f.stany_z.value);
  if (!dataSpisu || !stanyZ) throw new Error('Podaj datę spisu i datę importu stanów z Subiekta.');
  if (czasMs(stanyZ) > czasMs(dataSpisu)) throw new Error('Import stanów jest późniejszy niż spis – stany z Subiekta zawierają już ruchy po liczeniu. Zrób spis po imporcie albo popraw daty.');
  const sp = { id: 'inw-' + dataLok().replace(/-/g, '') + '-' + uuid().slice(0, 6), numer: nowyNumer(), status: 'w toku', osoba: f.osoba.value.trim() || 'Grażynka',
    uwagi: '', data: teraz(), dataSpisu, stanyZ, zatwierdzono: '', ruchy: ruchyPoImporcie(stanyZ, dataSpisu),
    poz: dane.cennik.filter(w => n0(w.stanGr) > 0).map(w => ({ s: w.symbol, n: w.nazwa, imp: n0(w.stanGr), p: null })) };
  uzupelnijPozycje(sp);
  return sp;
}

// ───────── widoki ─────────

function htmlNowej() {
  const t = new Date(); const p = n => String(n).padStart(2, '0');
  return `<form class="panel inw-nowa" data-form="nowa">
    <h2>Nowa inwentaryzacja – magazyn GR</h2>
    <p class="podpowiedz">Najlepiej: wczytaj do Subiekta wszystkie pliki PA i MM, zrób import stanów do arkusza Magazyn, wydrukuj arkusz do liczenia i dopiero wtedy licz.
      Sprzedaż i przesunięcia, których nie było w Subiekcie przy imporcie, aplikacja doliczy sama.</p>
    <div class="pola">
      <label class="pole"><span class="etykieta">Spis – stan na dzień i godzinę</span><input type="datetime-local" name="data_spisu" value="${esc(`${dataLok(t)}T${p(t.getHours())}:00`)}" required></label>
      <label class="pole"><span class="etykieta">Stany z Subiekta – import z dnia</span><input type="datetime-local" name="stany_z" value="${esc(naPole(dane.stanyZDnia))}" required></label>
      <label class="pole"><span class="etykieta">Liczy</span><input name="osoba" value="Grażynka" autocomplete="off"></label>
    </div>
    <p class="podpowiedz">Datę importu sprawdzisz w arkuszu Magazyn (karta APP_LOG – ostatni „Import Subiekt”). Podpowiedź z aplikacji to ostatnia zmiana arkusza Magazyn – może być późniejsza niż import.</p>
    <div class="przyciski"><button type="button" data-akcja="utworz">Utwórz i otwórz</button><button type="button" class="drugorzedny" data-akcja="anuluj-nowa">Anuluj</button></div>
  </form>`;
}

function htmlListyInw() {
  const lista = dane.inwentaryzacje;
  return `<section class="ekran ustawienia przesuniecia inw-darius">
    <h1>Inwentaryzacja</h1>
    <p class="podpowiedz">Grażynka liczy na kartce (arkusz do druku), a Ty wpisujesz ilości tutaj. Stan księgowy liczy się na dzień spisu – z importu stanów z Subiekta i ruchów z aplikacji po imporcie. Po zatwierdzeniu: arkusz PDF i pliki EPP (PW – nadwyżki, RW – braki) z datą spisu.</p>
    ${stan.nowa ? htmlNowej() : '<div class="przyciski"><button type="button" data-akcja="nowa">+ Nowa inwentaryzacja</button></div>'}
    ${lista.length ? `<ul class="pz-zgloszenia pelne">${lista.map(z => { const sp = spisZ(z); return `<li class="panel${['w toku', 'policzone'].includes(sp.status) ? ' wyroznij' : ''}" data-id="${esc(z.id)}">
      <div class="wy-gora"><b>${esc(z.numer || '')} · magazyn ${esc(z.magazyn || MAG)} · ${esc(sp.osoba)}</b><span class="pz-status s-${esc(sp.status === 'zatwierdzone' ? 'zatwierdzone' : 'sprawdzone')}">${esc(ETYKIETY[sp.status] || sp.status)}</span></div>
      <p class="mm-info">spis na ${esc(dzienTxt(sp.dataSpisu))}${sp.stanyZ ? ` · stany z Subiekta z ${esc(dzienTxt(sp.stanyZ))}` : ''}${sp.zatwierdzono ? ` · zatwierdzone ${esc(dzienTxt(sp.zatwierdzono))}` : ''}</p>
      <div class="przyciski"><button type="button" data-akcja="otworz-inw">Otwórz</button></div></li>`; }).join('')}</ul>` : '<p class="pusto">Nie ma jeszcze żadnej inwentaryzacji.</p>'}
    <div class="przyciski"><a class="przycisk drugorzedny" href="#sklep">← Sklep</a></div>
  </section>`;
}

function htmlRuchow(sp, zamknieta) {
  const uw = sp.ruchy.filter(r => r.uw !== false);
  return `<details class="panel inw-ruchy"${stan.ruchyOtwarte ? ' open' : ''}>
    <summary><b>Ruchy po imporcie stanów: ${uw.length} z ${sp.ruchy.length} uwzględnionych</b> <small>(sprzedaż ${uw.filter(r => r.rodzaj === 'sprzedaz').length}, MM ${uw.filter(r => r.rodzaj === 'mm').length})</small></summary>
    <p class="podpowiedz">Odznacz ruch, który był już w Subiekcie w chwili importu stanów albo wydarzył się po liczeniu.</p>
    ${sp.ruchy.length ? `<ul class="inw-lista-ruchow">${sp.ruchy.map(r => `<li data-r="${esc(r.id)}"><label>
      <input type="checkbox" data-pole="ruch" ${r.uw !== false ? 'checked' : ''} ${zamknieta ? 'disabled' : ''}>
      <span><b>${esc(r.id)}</b> · ${esc(dzienTxt(r.data))} · ${esc(r.opis)}<small>${Object.entries(r.poz).map(([s, q]) => `${esc(wariantZ(s)?.nazwa || s)} ${q > 0 ? '+' : '−'}${esc(liczbaNaTekst(Math.abs(q)))}`).join(' · ')}</small></span></label></li>`).join('')}</ul>`
      : '<p class="pusto">Brak ruchów – stan księgowy = stan z importu.</p>'}
    ${zamknieta ? '' : '<div class="przyciski"><button type="button" class="drugorzedny" data-akcja="odswiez-ruchy">↻ Odśwież ruchy (np. po dopisaniu zamówień)</button></div>'}
  </details>`;
}

function htmlPodsumowania(r) {
  return `<div class="inw-podsum" id="inw-podsum">
    <div><b>${r.poz.length - r.niepoliczone.length}/${r.poz.length}</b>policzone</div>
    <div><b>${r.braki.length}</b>braki (${esc(liczbaNaTekst(r.braki.reduce((a, x) => a + x.rozn, 0)))} szt.)</div>
    <div><b>${r.nadwyzki.length}</b>nadwyżki (+${esc(liczbaNaTekst(r.nadwyzki.reduce((a, x) => a + x.rozn, 0)))} szt.)</div>
  </div>
  <p class="mm-info" id="inw-wartosc">Wartość różnic: <b>${esc(kwotaTxt(r.wartosc))}</b> (ceny detaliczne brutto)</p>`;
}

const roznTxt = x => (x.rozn === null ? '' : x.rozn === 0 ? '✓' : (x.rozn > 0 ? '+' : '−') + liczbaNaTekst(Math.abs(x.rozn)));
const klasaWiersza = x => (x.rozn === null ? '' : x.rozn < 0 ? 'inw-minus' : x.rozn > 0 ? 'inw-plus' : 'inw-ok');

function htmlTabeli(r, zamknieta) {
  const slowa = normalizuj(stan.szukaj).split(/\s+/).filter(Boolean);
  const pokaz = r.poz.filter(x => (!slowa.length || slowa.every(s => normalizuj(x.n + ' ' + x.s).includes(s)))
    && (stan.filtr === 'wszystkie' || (stan.filtr === 'niepoliczone' ? x.p === null : stan.filtr === 'roznice' ? x.rozn : x.ruch)));
  let kat = '';
  return `<div class="inw-filtry">
      <label class="pole"><span class="etykieta">Szukaj</span><input type="search" data-pole="szukaj" value="${esc(stan.szukaj)}" placeholder="nazwa lub symbol" autocomplete="off"></label>
      <label class="pole"><span class="etykieta">Pokaż</span><select data-pole="filtr">${[['wszystkie', 'wszystkie'], ['niepoliczone', 'niepoliczone'], ['roznice', 'tylko różnice'], ['ruchy', 'z ruchami po imporcie']]
        .map(([k, e]) => `<option value="${k}" ${stan.filtr === k ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
    </div>
    <div class="inw-tabela-wrap"><table class="pz-tabela inw-tabela inw-spis"><thead><tr><th>Produkt</th><th title="Stan z importu z Subiekta">Import</th><th title="Ruchy z aplikacji po imporcie">Ruchy</th><th title="Stan księgowy na dzień spisu">Stan</th><th>Policzono</th><th>Różnica</th></tr></thead><tbody>
    ${pokaz.map(x => { const k = KAT.find(([kk]) => kk === katPozycji(x.w))?.[1] || 'Inne';
      const naglowek = k !== kat ? `<tr class="inw-kat"><td colspan="6">${esc(kat = k)}</td></tr>` : '';
      return `${naglowek}<tr data-s="${esc(x.s)}" class="${klasaWiersza(x)}"><td>${esc(x.n)} <small>${esc(x.s)}</small></td><td>${esc(liczbaNaTekst(x.imp))}</td>
        <td>${x.ruch ? (x.ruch > 0 ? '+' : '−') + esc(liczbaNaTekst(Math.abs(x.ruch))) : ''}</td><td><b>${esc(liczbaNaTekst(x.sys))}</b></td>
        <td>${zamknieta ? esc(liczbaNaTekst(x.p)) : `<input class="inw-pole-tab" data-pole="p" inputmode="numeric" value="${x.p === null ? '' : esc(liczbaNaTekst(x.p))}" placeholder="—" autocomplete="off" aria-label="Policzono: ${esc(x.n)}">`}</td>
        <td class="inw-rozn">${esc(roznTxt(x))}</td></tr>`; }).join('') || '<tr><td colspan="6">Nic nie pasuje do filtra.</td></tr>'}
    </tbody></table></div>`;
}

function htmlDodawania() {
  const slowa = normalizuj(stan.dodaj).split(/\s+/).filter(Boolean);
  const jest = new Set(stan.ed.poz.map(x => x.s));
  const wyniki = slowa.length ? dane.cennik.filter(w => !jest.has(w.symbol) && !usluga(w) && /INCO/.test(w.podmioty || 'INCO')
    && slowa.every(s => normalizuj(w.nazwa + ' ' + w.symbol).includes(s))).slice(0, 8) : [];
  return `<div class="inw-extra"><label class="pole szeroka"><span class="etykieta">Jest na półce, a nie ma na liście? Dodaj produkt</span>
    <input type="search" data-pole="dodaj" value="${esc(stan.dodaj)}" placeholder="🔍 nazwa lub symbol" autocomplete="off"></label>
    ${wyniki.map(w => `<button type="button" class="drugorzedny" data-akcja="dodaj-poz" data-v="${esc(w.symbol)}">+ ${esc(w.nazwa)} <small>${esc(w.symbol)}</small></button>`).join('')}</div>`;
}

function htmlEdycji() {
  const sp = stan.ed;
  const zamknieta = sp.status === 'zatwierdzone';
  const r = wyliczenia(sp);
  return `<section class="ekran ustawienia przesuniecia inw-darius" data-id="${esc(sp.id)}">
    <h1>${esc(sp.numer)} · magazyn GR</h1>
    <p class="mm-info"><span class="pz-status s-${zamknieta ? 'zatwierdzone' : 'sprawdzone'}">${esc(ETYKIETY[sp.status] || sp.status)}</span>
      Spis na <b>${esc(dzienTxt(sp.dataSpisu))}</b> · stany z Subiekta z <b>${esc(dzienTxt(sp.stanyZ) || '—')}</b> · liczy: ${esc(sp.osoba)}${sp.zatwierdzono ? ` · zatwierdzone ${esc(dzienTxt(sp.zatwierdzono))}` : ''}</p>
    ${!zamknieta && stan.daty ? `<form class="panel" data-form="daty"><div class="pola">
        <label class="pole"><span class="etykieta">Spis – stan na dzień i godzinę</span><input type="datetime-local" name="data_spisu" value="${esc(naPole(sp.dataSpisu))}"></label>
        <label class="pole"><span class="etykieta">Stany z Subiekta – import z dnia</span><input type="datetime-local" name="stany_z" value="${esc(naPole(sp.stanyZ))}"></label>
        <label class="pole"><span class="etykieta">Liczy</span><input name="osoba" value="${esc(sp.osoba)}" autocomplete="off"></label></div>
        <div class="przyciski"><button type="button" data-akcja="zapisz-daty">Zapisz daty i przelicz ruchy</button><button type="button" class="drugorzedny" data-akcja="daty">Anuluj</button></div></form>` : ''}
    <div class="przyciski">
      <button type="button" class="drugorzedny" data-akcja="arkusz-pusty">🖨 Arkusz do liczenia (bez stanów)</button>
      ${zamknieta ? '' : `<button type="button" class="drugorzedny" data-akcja="csv-wczytaj">⬆︎ Wczytaj CSV z ilościami</button>
        <button type="button" class="drugorzedny" data-akcja="csv-szablon">⬇︎ Szablon CSV</button>
        <input type="file" id="inw-csv" accept=".csv,.txt,text/csv,text/plain" hidden>
        <button type="button" class="drugorzedny" data-akcja="daty">Zmień daty</button>`}
    </div>
    ${htmlRuchow(sp, zamknieta)}
    ${htmlPodsumowania(r)}
    ${htmlTabeli(r, zamknieta)}
    ${zamknieta ? '' : htmlDodawania()}
    <label class="pole szeroka"><span class="etykieta">Uwagi</span><textarea data-pole="uwagi" rows="2" ${zamknieta ? 'disabled' : ''}>${esc(sp.uwagi)}</textarea></label>
    <div class="przyciski mm-zapis">
      ${zamknieta ? `<button type="button" data-akcja="pdf">⬇︎ PDF – arkusz inwentaryzacji</button>
        ${r.nadwyzki.length ? `<button type="button" class="drugorzedny" data-akcja="epp-pw">⬇︎ EPP: PW – nadwyżki (${r.nadwyzki.length})</button>` : ''}
        ${r.braki.length ? `<button type="button" class="drugorzedny" data-akcja="epp-rw">⬇︎ EPP: RW – braki (${r.braki.length})</button>` : ''}
        <button type="button" class="drugorzedny" data-akcja="odblokuj">↩︎ Cofnij zatwierdzenie</button>`
      : `<button type="button" data-akcja="zatwierdz-inw">✓ Zatwierdź</button>
        <button type="button" class="drugorzedny" data-akcja="zapisz-inw">💾 Zapisz</button>
        ${r.niepoliczone.length ? `<button type="button" class="drugorzedny" data-akcja="puste-zgodne">Puste = zgodne ze stanem (${r.niepoliczone.length})</button>` : ''}
        <button type="button" class="drugorzedny" data-akcja="pdf">Podgląd arkusza (PDF)</button>
        <button type="button" class="drugorzedny" data-akcja="anuluj-inw">Anuluj inwentaryzację</button>`}
      <button type="button" class="drugorzedny" data-akcja="lista">← Lista</button>
    </div>
    ${zamknieta ? '<p class="podpowiedz">Pliki EPP wczytaj w Subiekcie INCO (magazyn GR): najpierw pliki PA ze sprzedażą do dnia spisu, potem PW, na końcu RW. Data dokumentów = data spisu.</p>' : ''}
  </section>`;
}

function renderPelny() {
  if (stan.ed && !dane.inwentaryzacje.some(z => z.id === stan.ed.id)) stan.ed = null;
  $('#widok').innerHTML = stan.ed ? htmlEdycji() : htmlListyInw();
}

/** Po wpisaniu liczby: odświeża tylko wiersz i podsumowanie (bez przerysowania – kursor zostaje w polu). */
function odswiezWierszPelny(s) {
  const r = wyliczenia(stan.ed);
  const x = r.poz.find(y => y.s === s);
  const tr = document.querySelector(`.inw-spis tr[data-s="${CSS.escape(s)}"]`);
  if (x && tr) { tr.className = klasaWiersza(x); tr.querySelector('.inw-rozn').textContent = roznTxt(x); }
  const box = $('#inw-podsum');
  if (box) box.outerHTML = htmlPodsumowania(r).replace(/<p class="mm-info" id="inw-wartosc">[\s\S]*$/, '');
  const w = $('#inw-wartosc');
  if (w) w.innerHTML = `Wartość różnic: <b>${esc(kwotaTxt(r.wartosc))}</b> (ceny detaliczne brutto)`;
}

// ───────── pliki ─────────

function pobierzPlik(nazwa, bajty) {
  const url = URL.createObjectURL(new Blob([bajty], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url; a.download = nazwa; a.style.display = 'none';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function plikEpp(sp, typ) {
  const r = wyliczenia(sp);
  const lista = typ === 'PW' ? r.nadwyzki : r.braki;
  const data = String(sp.dataSpisu || dataLok()).slice(0, 10);
  const pozycje = lista.map(x => ({ symbol: x.s, nazwa: x.w.nazwa || x.n, typ: x.w.rodzaj || 'towar', jm: x.w.jm || 'szt.', ilosc: Math.abs(x.rozn), vat: 23, cenaCennik: x.cena, grupa: x.w.grupa || '' }));
  const nr = Number(String(sp.numer || '').split('-').pop()) || 1;
  const tresc = trescEppMM({ ...FIRMA_INCO, magazyn: 'GR', magazynNazwa: 'Grazanka', magazynOpis: 'Grazanka' }, [{ typ, numer: nr, pelnyNumer: `${typ} ${sp.numer}`, data,
    wystawca: ustawienia().kto || 'Stoisko', podtytul: 'Inwentaryzacja',
    uwagi: `Inwentaryzacja ${sp.numer} (magazyn GR, spis ${dzienTxt(data)}) - ${typ === 'PW' ? 'nadwyzki' : 'braki'}`, pozycje }]);
  pobierzPlik(`${typ}_GR_${sp.numer}.epp`, naCp1250(tresc));
}

function otworzHtml(html, nazwa) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const okno2 = window.open(url, '_blank');
  if (!okno2) { const a = document.createElement('a'); a.href = url; a.download = nazwa; document.body.append(a); a.click(); a.remove(); }
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

const STYL_DRUKU = `body{font:12px/1.35 Arial,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:16px 0 4px}p{margin:2px 0}
  table{width:100%;border-collapse:collapse;margin-top:8px}th,td{border:1px solid #999;padding:3px 5px;text-align:right}th.l,td.l{text-align:left}
  th{background:#eee}tr.r td{background:#f6f0e4;font-weight:bold}tr.k td{background:#e4ecf2;font-weight:bold;text-align:left}tr.o td{color:#888}
  .podpisy{display:flex;gap:60px;margin-top:40px}.podpisy div{flex:1;border-top:1px solid #333;padding-top:4px;text-align:center}
  .druk{margin:10px 0;padding:8px 14px;font-size:14px}@media print{.druk{display:none}}`;

/** Arkusz spisu z natury do liczenia na kartce – bez stanów systemowych, w kolejności ekranu wpisywania. */
function arkuszPusty(sp) {
  const r = wyliczenia(sp);
  let kat = '', lp = 0;
  const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Arkusz spisu ${esc(sp.numer)}</title><style>${STYL_DRUKU}
    td.wpis{width:90px}td.uw{width:160px}td,th{padding:6px 5px}</style></head><body>
  <button class="druk" onclick="print()">Drukuj</button>
  <h1>Arkusz spisu z natury ${esc(sp.numer)} – magazyn GR (Grażynka)</h1>
  <p>ONE RIVER – podmiot INCO · spis na dzień: ${esc(dzienTxt(sp.dataSpisu))} · liczy: ${esc(sp.osoba)}</p>
  <p>Policz wszystko, co jest na półkach. Wpisz liczbę sztuk; jeśli czegoś nie ma – wpisz 0. Produkty spoza listy dopisz na końcu.</p>
  <table><thead><tr><th>Lp.</th><th class="l">Nazwa</th><th class="l">Symbol</th><th>Policzono</th><th class="l">Uwagi</th></tr></thead><tbody>
  ${r.poz.map(x => { const k = KAT.find(([kk]) => kk === katPozycji(x.w))?.[1] || 'Inne';
    const nagl = k !== kat ? `<tr class="k"><td colspan="5">${esc(kat = k)}</td></tr>` : '';
    return `${nagl}<tr><td>${++lp}</td><td class="l">${esc(x.n)}</td><td class="l">${esc(x.s)}</td><td class="wpis"></td><td class="uw"></td></tr>`; }).join('')}
  ${Array.from({ length: 8 }, () => `<tr><td>${++lp}</td><td class="l"></td><td class="l"></td><td class="wpis"></td><td class="uw"></td></tr>`).join('')}
  </tbody></table>
  <p style="margin-top:14px">Spis zakończono: data ............ godzina ........</p>
  <div class="podpisy"><div>Osoba licząca</div><div>Sprawdził</div></div>
  <script>setTimeout(function(){print()},400)<\/script></body></html>`;
  otworzHtml(html, `Arkusz_spisu_${sp.numer}.html`);
}

/** Protokół: stan z importu, ruchy, stan księgowy na dzień spisu, policzono, różnica, wartość + lista ruchów. */
function arkuszPdf(sp) {
  const r = wyliczenia(sp);
  const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Arkusz inwentaryzacji ${esc(sp.numer)}</title><style>${STYL_DRUKU}</style></head><body>
  <button class="druk" onclick="print()">Drukuj / Zapisz jako PDF</button>
  <h1>Arkusz inwentaryzacji ${esc(sp.numer)} – magazyn GR (Grażynka)${sp.status === 'zatwierdzone' ? '' : ' – PROJEKT'}</h1>
  <p>ONE RIVER – podmiot INCO · spis na dzień: <b>${esc(dzienTxt(sp.dataSpisu))}</b> · stany z Subiekta z: ${esc(dzienTxt(sp.stanyZ) || '—')}${sp.zatwierdzono ? ` · zatwierdzone: ${esc(dzienTxt(sp.zatwierdzono))}` : ''}</p>
  <p>Osoba licząca: ${esc(sp.osoba)} · pozycji: ${r.poz.length} · różnic: ${r.rozne.length} · wartość różnic (ceny detaliczne brutto): ${esc(kwotaTxt(r.wartosc))}</p>
  ${sp.uwagi ? `<p>Uwagi: ${esc(sp.uwagi)}</p>` : ''}
  <table><thead><tr><th>Lp.</th><th class="l">Symbol</th><th class="l">Nazwa</th><th>Stan z importu</th><th>Ruchy po imporcie</th><th>Stan księgowy</th><th>Policzono</th><th>Różnica</th><th>Cena</th><th>Wartość różnicy</th></tr></thead><tbody>
  ${r.poz.map((x, i) => `<tr class="${x.rozn ? 'r' : ''}"><td>${i + 1}</td><td class="l">${esc(x.s)}</td><td class="l">${esc(x.n)}</td><td>${esc(liczbaNaTekst(x.imp))}</td>
    <td>${x.ruch ? (x.ruch > 0 ? '+' : '') + esc(liczbaNaTekst(x.ruch)) : ''}</td><td>${esc(liczbaNaTekst(x.sys))}</td><td>${esc(liczbaNaTekst(x.p))}</td>
    <td>${x.rozn ? (x.rozn > 0 ? '+' : '') + esc(liczbaNaTekst(x.rozn)) : x.rozn === 0 ? '0' : ''}</td><td>${esc(kwotaTxt(x.cena))}</td><td>${x.rozn ? esc(kwotaTxt(x.wartosc)) : ''}</td></tr>`).join('')}
  <tr><td colspan="7" class="l"><b>Razem</b></td><td><b>${r.suma > 0 ? '+' : ''}${esc(liczbaNaTekst(r.suma))}</b></td><td></td><td><b>${esc(kwotaTxt(r.wartosc))}</b></td></tr>
  </tbody></table>
  <h2>Ruchy po imporcie stanów (do chwili spisu)</h2>
  ${sp.ruchy.length ? `<table><thead><tr><th class="l">Dokument</th><th class="l">Data</th><th class="l">Opis</th><th class="l">Pozycje</th><th>Uwzględniony</th></tr></thead><tbody>
    ${sp.ruchy.map(x => `<tr class="${x.uw === false ? 'o' : ''}"><td class="l">${esc(x.id)}</td><td class="l">${esc(dzienTxt(x.data))}</td><td class="l">${esc(x.opis)}</td>
      <td class="l">${Object.entries(x.poz).map(([s, q]) => `${esc(s)} ${q > 0 ? '+' : ''}${esc(liczbaNaTekst(q))}`).join(', ')}</td><td>${x.uw === false ? 'nie' : 'tak'}</td></tr>`).join('')}</tbody></table>` : '<p>Brak.</p>'}
  <div class="podpisy"><div>Osoba licząca</div><div>Zatwierdził</div></div>
  <script>setTimeout(function(){print()},400)<\/script></body></html>`;
  otworzHtml(html, `Arkusz_${sp.numer}.html`);
}

// ───────── CSV z ilościami ─────────
// Szablon: Lp;Symbol;Nazwa;Policzono (kolejność jak na arkuszu do liczenia). Wczytanie: kolumna z symbolem
// (Symbol / Indeks / Kod) albo nazwą i kolumna z ilością (Policzono / Ilość / Stan / Szt.). Separator ; , lub tabulator,
// przecinek dziesiętny, UTF-8 albo Windows-1250 (Excel). Pozycje spoza CSV zostają bez zmian.

function szablonCsv(sp) {
  const r = wyliczenia(sp);
  const pole = v => (/[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const wiersze = [['Lp', 'Symbol', 'Nazwa', 'Policzono'], ...r.poz.map((x, i) => [i + 1, x.s, x.n, x.p === null ? '' : liczbaNaTekst(x.p)])];
  pobierzPlik(`Spis_${sp.numer}.csv`, new TextEncoder().encode('﻿' + wiersze.map(w => w.map(pole).join(';')).join('\r\n') + '\r\n'));
}

function rozbierzCsv(tekst) {
  const linie = tekst.replace(/^﻿/, '').split(/\r\n|\n|\r/).filter(l => l.trim());
  if (!linie.length) return [];
  const pierwsza = linie[0];
  const sep = ['\t', ';', ','].map(s => [s, pierwsza.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  return linie.map(l => {
    const pola = []; let biez = '', cud = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (cud) { if (c === '"' && l[i + 1] === '"') { biez += '"'; i++; } else if (c === '"') cud = false; else biez += c; }
      else if (c === '"') cud = true;
      else if (c === sep) { pola.push(biez.trim()); biez = ''; }
      else biez += c;
    }
    pola.push(biez.trim());
    return pola;
  });
}

async function wczytajCsv(plik) {
  const sp = stan.ed;
  if (!plik || !sp) return;
  const bajty = new Uint8Array(await plik.arrayBuffer());
  let tekst;
  try { tekst = new TextDecoder('utf-8', { fatal: true }).decode(bajty); } catch { tekst = new TextDecoder('windows-1250').decode(bajty); }
  const wiersze = rozbierzCsv(tekst);
  if (!wiersze.length) throw new Error('Plik jest pusty.');
  const norm = s => normalizuj(s).replace(/[^a-z0-9]/g, '');
  const nagl = wiersze[0].map(norm);
  const szukaj = wzory => { for (const w of wzory) { const i = nagl.findIndex(h => w.test(h)); if (i >= 0) return i; } return -1; };
  let iSym = szukaj([/^symbol/, /^indeks/, /^kod/]);
  let iNaz = szukaj([/^nazwa/, /^produkt/, /^towar/]);
  let iIle = szukaj([/policz/, /^ilosc/, /^ilo/, /^stan/, /^szt/]);
  let dane0 = 1;
  if (iIle < 0) {   // bez nagłówka: symbol w pierwszej kolumnie, ilość w ostatniej
    dane0 = 0; iSym = 0; iIle = wiersze[0].length - 1; iNaz = -1;
  }
  if (iSym < 0 && iNaz < 0) throw new Error('Nie znalazłem kolumny z symbolem ani z nazwą produktu.');
  const wgSymbolu = new Map(), wgNazwy = new Map();
  sp.poz.forEach(x => { wgSymbolu.set(norm(x.s), x); wgNazwy.set(norm(x.n), x); });
  dane.cennik.forEach(w => { if (!wgNazwy.has(norm(w.nazwa))) wgNazwy.set(norm(w.nazwa), { s: w.symbol, n: w.nazwa, nowy: true }); if (!wgSymbolu.has(norm(w.symbol))) wgSymbolu.set(norm(w.symbol), { s: w.symbol, n: w.nazwa, nowy: true }); });
  let wpisane = 0, dodane = 0, puste = 0;
  const nieznane = [], zle = [];
  for (const w of wiersze.slice(dane0)) {
    const ileTxt = String(w[iIle] ?? '').trim();
    const symbol = iSym >= 0 ? String(w[iSym] ?? '').trim() : '';
    const nazwa = iNaz >= 0 ? String(w[iNaz] ?? '').trim() : '';
    if (!symbol && !nazwa) continue;
    if (ileTxt === '') { puste++; continue; }
    const ile = liczba(ileTxt.replace(/\s|szt\.?/gi, ''));
    if (!isFinite(ile) || ile < 0) { zle.push(`${symbol || nazwa}: „${ileTxt}”`); continue; }
    let x = (symbol && wgSymbolu.get(norm(symbol))) || (nazwa && (wgNazwy.get(norm(nazwa)) || wgSymbolu.get(norm(nazwa))));
    if (!x) { nieznane.push(symbol || nazwa); continue; }
    if (x.nowy) {
      const wr = wariantZ(x.s);
      const nowa = { s: x.s, n: x.n, imp: n0(wr?.stanGr), p: null };
      sp.poz.push(nowa); wgSymbolu.set(norm(x.s), nowa); wgNazwy.set(norm(x.n), nowa); x = nowa; dodane++;
    }
    x.p = ile; wpisane++;
  }
  zapiszPozniej(); stan.filtr = 'wszystkie'; bezSkoku(renderPelny);
  const r = wyliczenia(sp);
  await okno('Wczytano CSV', `<p>Wpisane ilości: <b>${wpisane}</b>${dodane ? ` (w tym ${dodane} produktów dodanych do listy)` : ''}.
    ${puste ? ` Puste w pliku: ${puste} (bez zmian).` : ''}</p>
    <p>Na liście niepoliczone: <b>${r.niepoliczone.length}</b> · braki: ${r.braki.length} · nadwyżki: ${r.nadwyzki.length}.</p>
    ${nieznane.length ? `<p><b>Nie rozpoznano (${nieznane.length}):</b> ${nieznane.slice(0, 20).map(esc).join(', ')}${nieznane.length > 20 ? '…' : ''}</p>` : ''}
    ${zle.length ? `<p><b>Zła ilość (${zle.length}):</b> ${zle.slice(0, 20).map(esc).join(', ')}</p>` : ''}`,
  [{ etykieta: 'OK', wartosc: true }]);
}

// ───────── zdarzenia ─────────

async function klikPelny(e) {
  const b = e.target.closest('[data-akcja]');
  if (!b) return;
  const a = b.dataset.akcja;
  try {
    if (a === 'nowa') { stan.nowa = true; bezSkoku(renderPelny); return; }
    if (a === 'anuluj-nowa') { stan.nowa = false; bezSkoku(renderPelny); return; }
    if (a === 'utworz') {
      const sp = nowaInwentaryzacja(b.closest('form'));
      b.disabled = true;
      await zapisz(doZapisu(sp));
      stan.nowa = false; stan.ed = sp; stan.szukaj = ''; stan.filtr = 'wszystkie'; stan.ruchyOtwarte = true;
      window.scrollTo(0, 0); renderPelny();
      toast(`Utworzono ${sp.numer}. Wydrukuj arkusz do liczenia albo wpisz ilości z kartki.`, 'ok', 6000);
      return;
    }
    if (a === 'otworz-inw') {
      const z = dane.inwentaryzacje.find(x => x.id === b.closest('[data-id]')?.dataset.id);
      if (!z) return;
      stan.ed = spisZ(z);
      try { const k = JSON.parse(localStorage.getItem(KOPIA) || 'null'); if (k && k.id === z.id && stan.ed.status !== 'zatwierdzone') stan.ed = { ...stan.ed, poz: k.poz, ruchy: k.ruchy, uwagi: k.uwagi }; } catch { /* brak kopii */ }
      stan.szukaj = ''; stan.filtr = 'wszystkie'; stan.daty = false; stan.dodaj = ''; stan.ruchyOtwarte = false;
      window.scrollTo(0, 0); renderPelny(); return;
    }
    const sp = stan.ed;
    if (!sp) return;
    if (a === 'lista') { stan.ed = null; window.scrollTo(0, 0); renderPelny(); return; }
    if (a === 'arkusz-pusty') { arkuszPusty(sp); return; }
    if (a === 'csv-szablon') { szablonCsv(sp); return; }
    if (a === 'csv-wczytaj') { const i = $('#inw-csv'); if (i) { i.value = ''; i.click(); } return; }
    if (a === 'pdf') { arkuszPdf(sp); return; }
    if (a === 'epp-pw') { plikEpp(sp, 'PW'); return; }
    if (a === 'epp-rw') { plikEpp(sp, 'RW'); return; }
    if (a === 'daty') { stan.daty = !stan.daty; bezSkoku(renderPelny); return; }
    if (a === 'zapisz-daty') {
      const f = b.closest('form');
      const dataSpisu = zPola(f.data_spisu.value), stanyZ = zPola(f.stany_z.value);
      if (!dataSpisu || !stanyZ) throw new Error('Podaj obie daty.');
      if (czasMs(stanyZ) > czasMs(dataSpisu)) throw new Error('Import stanów jest późniejszy niż spis.');
      Object.assign(sp, { dataSpisu, stanyZ, osoba: f.osoba.value.trim() || sp.osoba });
      sp.ruchy = ruchyPoImporcie(stanyZ, dataSpisu, sp.ruchy);
      uzupelnijPozycje(sp);
      stan.daty = false; stan.ruchyOtwarte = true;
      await zapisz(doZapisu(sp)); bezSkoku(renderPelny); toast('Daty zapisane, ruchy przeliczone.', 'ok'); return;
    }
    if (a === 'odswiez-ruchy') {
      sp.ruchy = ruchyPoImporcie(sp.stanyZ, sp.dataSpisu, sp.ruchy);
      uzupelnijPozycje(sp); stan.ruchyOtwarte = true;
      zapiszPozniej(); bezSkoku(renderPelny); toast(`Ruchy: ${sp.ruchy.length}.`, 'ok'); return;
    }
    if (a === 'dodaj-poz') {
      const w = wariantZ(b.dataset.v);
      if (w && !sp.poz.some(x => x.s === w.symbol)) sp.poz.push({ s: w.symbol, n: w.nazwa, imp: n0(w.stanGr), p: null });
      stan.dodaj = ''; stan.szukaj = w ? w.nazwa : stan.szukaj; stan.filtr = 'wszystkie';
      zapiszPozniej(); bezSkoku(renderPelny);
      document.querySelector(`.inw-spis tr[data-s="${CSS.escape(b.dataset.v)}"] input`)?.focus();
      return;
    }
    if (a === 'zapisz-inw') { clearTimeout(zegarZapisu); await zapisz(doZapisu(sp)); toast('Zapisane.', 'ok'); return; }
    if (a === 'puste-zgodne') {
      const r = wyliczenia(sp);
      const tak = await okno('Uzupełnić puste pozycje?', `<p>${r.niepoliczone.length} niepoliczonych pozycji dostanie ilość równą stanowi księgowemu (różnica 0).
        Rób to tylko, gdy na kartce te pozycje się zgadzały.</p>`, [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Uzupełnij', wartosc: true }]);
      if (!tak) return;
      const sysWg = new Map(r.poz.map(x => [x.s, x.sys]));
      sp.poz.forEach(x => { if (x.p === null) x.p = Math.max(0, sysWg.get(x.s) || 0); });
      zapiszPozniej(); bezSkoku(renderPelny); return;
    }
    if (a === 'zatwierdz-inw') {
      const r = wyliczenia(sp);
      if (r.niepoliczone.length) { stan.filtr = 'niepoliczone'; bezSkoku(renderPelny); throw new Error(`Zostało ${r.niepoliczone.length} niepoliczonych pozycji – wpisz ilości (0, jeśli nie ma).`); }
      const tak = await okno(`Zatwierdzić ${sp.numer}?`, `<p>Spis na ${esc(dzienTxt(sp.dataSpisu))} · braki: ${r.braki.length} · nadwyżki: ${r.nadwyzki.length} · wartość różnic ${esc(kwotaTxt(r.wartosc))}.</p>
        <p>Po zatwierdzeniu pobierzesz pliki EPP (PW i RW) z datą ${esc(dzienTxt(String(sp.dataSpisu).slice(0, 10)))}.</p>`,
        [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Zatwierdź', wartosc: true }]);
      if (!tak) return;
      clearTimeout(zegarZapisu);
      sp.status = 'zatwierdzone'; sp.zatwierdzono = teraz();
      await zapisz(doZapisu(sp));
      try { localStorage.removeItem(KOPIA); } catch { /* bez znaczenia */ }
      bezSkoku(renderPelny); toast('Zatwierdzone. Pobierz pliki EPP i wczytaj w Subiekcie.', 'ok', 6000); return;
    }
    if (a === 'odblokuj') {
      const tak = await okno('Cofnąć zatwierdzenie?', '<p>Jeśli pliki PW/RW są już w Subiekcie, po poprawkach usuń je tam i wczytaj nowe.</p>',
        [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Cofnij', wartosc: true }]);
      if (!tak) return;
      sp.status = 'w toku'; sp.zatwierdzono = '';
      await zapisz(doZapisu(sp)); bezSkoku(renderPelny); return;
    }
    if (a === 'anuluj-inw') {
      const tak = await okno(`Anulować ${sp.numer}?`, '<p>Inwentaryzacja zostanie na liście jako anulowana.</p>',
        [{ etykieta: 'Nie', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Anuluj inwentaryzację', wartosc: true }]);
      if (!tak) return;
      clearTimeout(zegarZapisu);
      sp.status = 'anulowane';
      await zapisz(doZapisu(sp)); stan.ed = null; renderPelny();
    }
  } catch (err) { toast(err.message, 'blad', 8000); }
}

function wejsciePelne(e) {
  const pole = e.target.dataset.pole;
  const sp = stan.ed;
  if (!sp) return;
  if ((pole === 'szukaj' || pole === 'dodaj') && e.type === 'input') {
    stan[pole] = e.target.value;
    bezSkoku(renderPelny);
    const i = $(`[data-pole="${pole}"]`); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
    return;
  }
  if (pole === 'filtr') { stan.filtr = e.target.value; bezSkoku(renderPelny); return; }
  if (e.target.id === 'inw-csv' && e.type === 'change') { wczytajCsv(e.target.files?.[0]).catch(err => toast(err.message, 'blad', 8000)); return; }
  if (pole === 'uwagi') { sp.uwagi = e.target.value; zapiszPozniej(); return; }
  if (pole === 'ruch' && e.type === 'change') {
    const r = sp.ruchy.find(x => x.id === e.target.closest('[data-r]')?.dataset.r);
    if (r) { r.uw = e.target.checked; stan.ruchyOtwarte = true; zapiszPozniej(); bezSkoku(renderPelny); }
    return;
  }
  if (pole === 'p' && e.type === 'input') {
    const s = e.target.closest('[data-s]')?.dataset.s;
    const x = sp.poz.find(y => y.s === s);
    if (!x) return;
    const t = e.target.value.trim();
    const n = liczba(t);
    x.p = t === '' ? null : (isFinite(n) && n >= 0 ? n : x.p);
    zapiszPozniej(); odswiezWierszPelny(s);
  }
}

/** Enter w polu „Policzono” → następne pole (jak przepisywanie kartki z góry na dół). */
function klawiszPelny(e) {
  if (e.key !== 'Enter' || e.target.dataset?.pole !== 'p') return;
  e.preventDefault();
  const pola = [...document.querySelectorAll('.inw-spis input[data-pole="p"]')];
  const i = pola.indexOf(e.target);
  if (pola[i + 1]) { pola[i + 1].focus(); pola[i + 1].select(); }
}

let klawiszeGotowe = false;
export const ekran = {
  render: () => {
    if (!trybProsty() && !klawiszeGotowe) { document.addEventListener('keydown', klawiszPelny); klawiszeGotowe = true; }
    return trybProsty() ? renderProsty() : renderPelny();
  },
  klik: e => (trybProsty() ? klikProsty(e) : klikPelny(e)),
  wejscie: e => (trybProsty() ? wejscieProste(e) : wejsciePelne(e)),
  zmiana: e => (trybProsty() ? zmianaProsta(e) : wejsciePelne(e)),
};
