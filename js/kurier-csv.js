// Eksport zamówienia wysyłkowego do pliku CSV dla BL Paczki (zamówienie kuriera).
// Format jak w przykładzie importu BL Paczki: nagłówek 40 kolumn, separator „;”, UTF-8, liczby z kropką, data RRRR-MM-DD.
// Dane odbiorcy: z kolumn adres_* (formularz) albo rozbite z „adres_dostawy” (wpis ręczny) + klient (telefon, e-mail) – do poprawy w oknie.
// Paczka: kartony (jak w narzędziu „Przesyłki do BL Paczki”), waga, kurier wg przewoźnika, punkt odbioru (kod paczkomatu z adresu).
// Nadawca: osobno dla magazynu GR (Grażynka) i INC (Elsterska) – karta USTAWIENIA „nadawca:GR” / „nadawca:INC” (JSON), zapamiętywany po eksporcie.

import { esc, num, toast, okno, dataLok } from './util.js';
import { klient, pozycjeZamowienia, ustawienieTekst, wczytaj } from './dane.js';
import { czyTransport, POBRANIE, magazynZam } from './konfiguracja.js';
import * as sync from './sync.js';

export const NAGLOWEK = ['rodzaj przesylki', 'dlugosc', 'szerokosc', 'wysokosc', 'waga', 'ksztalt i rodzaj opakowania', 'zawartosc przesylki',
  'sposob nadania', 'sposob doreczenia', 'imie i nazwisko odbiorcy', 'nazwa firmy odbiorcy', 'ulica odbiorcy', 'numer budynku odbiorcy',
  'numer mieszkania odbiorcy', 'kraj odbiorcy', 'kod pocztowy odbiorcy', 'miasto odbiorcy', 'adres e-mail odbiorcy', 'numer telefonu odbiorcy',
  'kurier', 'imie i nazwisko nadawcy', 'nazwa firmy nadawcy', 'ulica nadawcy', 'numer budynku nadawcy', 'numer mieszkania nadawcy',
  'kod pocztowy nadawcy', 'miasto nadawcy', 'adres e-mail nadawcy', 'numer telefonu nadawcy', 'data odbioru', 'godzina odbioru od',
  'godzina odbioru do', 'kod punktu odbioru', 'ubezpieczenie', 'pobranie', 'paczka w weekend', 'ostroznie', 'wniesienie',
  'wniesienie i rozpakowanie', 'zwrot palet'];

const KARTONY = [
  { id: 'koperta', nazwa: 'Koperta 35×25×3', rodzaj: 'koperta', d: 35, s: 25, w: 3, kg: 0.3 },
  { id: 's', nazwa: 'Karton S 30×20×10', rodzaj: 'paczka', d: 30, s: 20, w: 10, kg: 1 },
  { id: 'm', nazwa: 'Karton M 40×30×20', rodzaj: 'paczka', d: 40, s: 30, w: 20, kg: 2 },
  { id: 'l', nazwa: 'Karton L 60×40×30', rodzaj: 'paczka', d: 60, s: 40, w: 30, kg: 5 },
];
const KURIERZY = ['paczkomaty', 'inpost', 'pocztex', 'dpd', 'dhl', 'gls', 'ups', 'fedex', 'orlen', 'geis'];
const NAZWY_KURIEROW = { paczkomaty: 'InPost Paczkomaty (paczkomaty)', inpost: 'InPost Kurier (inpost)', pocztex: 'Poczta Polska / Pocztex (pocztex)', dpd: 'DPD (dpd)',
  dhl: 'DHL (dhl)', gls: 'GLS (gls)', ups: 'UPS (ups)', fedex: 'FedEx (fedex)', orlen: 'Orlen Paczka (orlen)', geis: 'Geis (geis)' };
const NADANIE = [['odbior przez kuriera', 'kurier odbiera od nas'], ['dostarcze przesylke do punktu', 'zanosimy do punktu']];
const DORECZENIE = [['kurier', 'do drzwi'], ['punkt odbioru', 'punkt odbioru / paczkomat']];
const KLUCZ = 'or-stoisko-kurier-csv';
// Ustawienia domyślne (ostatnio wpisane): karta USTAWIENIA „kurier:domyslne” (wspólne dla urządzeń) + kopia w telefonie.
const pamiec = () => {
  let lok = {}, wsp = {};
  try { lok = JSON.parse(localStorage.getItem(KLUCZ)) || {}; } catch { /* brak */ }
  try { wsp = JSON.parse(ustawienieTekst('kurier:domyslne') || '{}') || {}; } catch { /* brak */ }
  return { ...lok, ...wsp };
};
/** Formularz zapisany przy tym zamówieniu (ZAMOWIENIA.kurier_csv) albo null. */
const zapisanyDla = z => { try { const f = JSON.parse(z.kurier_csv || 'null'); return f && typeof f === 'object' ? f : null; } catch { return null; } };

const KRAJE = { polska: 'PL', poland: 'PL', niemcy: 'DE', germany: 'DE', deutschland: 'DE', francja: 'FR', france: 'FR', hiszpania: 'ES', spain: 'ES', espana: 'ES',
  wlochy: 'IT', italy: 'IT', italia: 'IT', portugalia: 'PT', portugal: 'PT', holandia: 'NL', netherlands: 'NL', nederland: 'NL', belgia: 'BE', belgium: 'BE',
  austria: 'AT', osterreich: 'AT', czechy: 'CZ', czechia: 'CZ', slowacja: 'SK', slovakia: 'SK', wegry: 'HU', hungary: 'HU', litwa: 'LT', lithuania: 'LT',
  lotwa: 'LV', latvia: 'LV', estonia: 'EE', dania: 'DK', denmark: 'DK', szwecja: 'SE', sweden: 'SE', finlandia: 'FI', finland: 'FI', irlandia: 'IE', ireland: 'IE',
  luksemburg: 'LU', luxembourg: 'LU', slowenia: 'SI', slovenia: 'SI', chorwacja: 'HR', croatia: 'HR', rumunia: 'RO', romania: 'RO', bulgaria: 'BG', grecja: 'GR',
  greece: 'GR', szwajcaria: 'CH', switzerland: 'CH', schweiz: 'CH', norwegia: 'NO', norway: 'NO', 'wielka brytania': 'GB', 'united kingdom': 'GB', uk: 'GB',
  anglia: 'GB', england: 'GB' };
const PREFIKSY = [['+420', 'CZ'], ['+421', 'SK'], ['+351', 'PT'], ['+352', 'LU'], ['+353', 'IE'], ['+358', 'FI'], ['+359', 'BG'], ['+370', 'LT'], ['+371', 'LV'],
  ['+372', 'EE'], ['+385', 'HR'], ['+386', 'SI'], ['+48', 'PL'], ['+49', 'DE'], ['+33', 'FR'], ['+34', 'ES'], ['+39', 'IT'], ['+31', 'NL'], ['+32', 'BE'], ['+43', 'AT'],
  ['+41', 'CH'], ['+44', 'GB'], ['+36', 'HU'], ['+45', 'DK'], ['+46', 'SE'], ['+47', 'NO'], ['+40', 'RO'], ['+30', 'GR']];
const norm = s => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

function nastepnyDzienRoboczy() {
  const d = new Date(); d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return dataLok(d);
}

/** „Ulmenstraße 33/2”, „225 Avenue Aristide Briand”, „ul. Lipowa 10 m. 4” → { ulica, nr, lokal }. */
function rozbijUlice(t) {
  let s = String(t || '').trim().replace(/^(ul\.?|ulica)\s+/i, '');
  let m = /^(.*?)[\s,]+(\d+[A-Za-z]?)(?:\s*(?:\/|m\.?|lok\.?|apt\.?)\s*([\w-]+))?$/.exec(s);
  if (m && m[1]) return { ulica: m[1].trim(), nr: m[2], lokal: m[3] || '' };
  m = /^(\d+[A-Za-z]?(?:\s?(?:bis|ter))?)[\s,]+(.+)$/i.exec(s);
  if (m) return { ulica: m[2].trim(), nr: m[1].replace(/\s+/g, ''), lokal: '' };
  return { ulica: s, nr: '', lokal: '' };
}

/** Kod punktu (paczkomat PL: WAW01A, KUT053; za granicą: FR034961) z początku adresu. */
const KOD_PUNKTU = /^([A-Z]{2,3}\d{2,6}[A-Z]{0,3})\b/;

/** Rozbicie wolnego tekstu adresu („Imię Nazwisko \n Ulica 33, 18057. \n Rostock, Deutschland.”). */
export function rozbijAdres(tekst, domyslnyKraj = '') {
  const w = { punkt: '', nazwa: '', ulica: '', nr: '', lokal: '', kod: '', miasto: '', kraj: domyslnyKraj };
  let t = String(tekst || '').trim();
  const p = KOD_PUNKTU.exec(t);
  if (p) { w.punkt = p[1]; t = t.slice(p[0].length).replace(/^[\s,;-]+/, ''); }
  let czesci = t.split(/\n|,|;/).map(x => x.trim().replace(/\.+$/, '').trim()).filter(Boolean);
  // kraj – ostatnia część, jeśli to nazwa kraju albo kod ISO
  const ost = czesci[czesci.length - 1];
  if (ost && (KRAJE[norm(ost)] || /^[A-Z]{2}$/.test(ost))) { w.kraj = KRAJE[norm(ost)] || ost; czesci.pop(); }
  // kod pocztowy (może być w osobnej części albo razem z miastem)
  const iKod = czesci.findIndex(x => /\b(\d{2}-\d{3}|\d{4,5})\b/.test(x) && !/[A-Za-zÀ-ž]{3,}.*\d+[A-Za-z]?$/.test(x.replace(/\b(\d{2}-\d{3}|\d{4,5})\b.*/, '').trim() + ' 0') || /^\s*(\d{2}-\d{3}|\d{4,5})\b/.test(x));
  if (iKod >= 0) {
    const x = czesci[iKod];
    const m = /\b(\d{2}-\d{3}|\d{4,5})\b/.exec(x);
    w.kod = m[1];
    const reszta = (x.slice(0, m.index) + ' ' + x.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
    if (reszta && !/\d/.test(reszta)) w.miasto = reszta;
    czesci.splice(iKod, 1);
    if (!w.miasto && czesci[iKod] && !/\d/.test(czesci[iKod])) { w.miasto = czesci[iKod]; czesci.splice(iKod, 1); }
  }
  // ulica z numerem
  const iUl = czesci.findIndex(x => /\d/.test(x));
  if (iUl >= 0) { Object.assign(w, rozbijUlice(czesci[iUl])); czesci.splice(iUl, 1); }
  // pierwsza część bez cyfr przed ulicą = odbiorca; ostatnia bez cyfr = miasto (jeśli nie ma)
  if (czesci.length && !w.miasto && czesci.length > 1) w.miasto = czesci.pop();
  if (czesci.length) w.nazwa = czesci.shift();
  if (!w.miasto && czesci.length) w.miasto = czesci.pop();
  return w;
}

function kurierZ(z) {
  const t = norm(`${z.przewoznik || ''} ${z.dostawa || ''}`);
  if (z.punkt_odbioru) {   // inny przewoźnik z punktem odbioru (DPD Pickup, DHL POP, Orlen…)
    const k = ['dpd', 'dhl', 'gls', 'ups', 'fedex', 'orlen'].find(x => t.includes(x)) || (/poczt/.test(t) ? 'pocztex' : '');
    return { kurier: k, doreczenie: 'punkt odbioru' };
  }
  if (/paczkomat/.test(t) && !/international/.test(t)) return { kurier: 'paczkomaty', doreczenie: 'punkt odbioru' };
  if (/international/.test(t)) return { kurier: 'inpost', doreczenie: 'punkt odbioru' };
  if (/inpost/.test(t)) return { kurier: 'inpost', doreczenie: 'kurier' };
  if (/poczt|pocztex/.test(t)) return { kurier: 'pocztex', doreczenie: 'kurier' };
  for (const k of ['dpd', 'dhl', 'gls', 'ups', 'fedex', 'orlen']) if (t.includes(k)) return { kurier: k, doreczenie: 'kurier' };
  return { kurier: '', doreczenie: 'kurier' };
}

function nadawcaDla(mag) {
  try { const n = JSON.parse(ustawienieTekst('nadawca:' + mag) || 'null'); if (n) return n; } catch { /* brak */ }
  const p = pamiec().nadawcy?.[mag];
  return p || { nazwa: '', firma: 'ONE RIVER sp. z o.o.', ulica: '', nr: '', lokal: '', kod: '', miasto: 'Warszawa', email: 'info@oneriver.pl', telefon: '' };
}

const kluczPrzewoznika = z => `${z.przewoznik || z.dostawa || ''}${z.punkt_odbioru ? '|punkt' : ''}`;

/** Dane startowe: to, co wpisano ostatnio przy tym zamówieniu, a jeśli nic – z zamówienia + ostatnio używane ustawienia. */
function daneStartowe(z) {
  const zap = zapisanyDla(z);
  if (zap) {
    const f = { ...daneDomyslne(z), ...zap, nadawca: { ...nadawcaDla(zap.mag || (magazynZam(z) === 'GR' ? 'GR' : 'INC')), ...(zap.nadawca || {}) } };
    if (!f.data || f.data < dataLok()) f.data = nastepnyDzienRoboczy();     // data odbioru nie może być w przeszłości
    return f;
  }
  return daneDomyslne(z);
}

function daneDomyslne(z) {
  const k = z._klient || klient(z.klient_id);   // szkic zamówienia (przed zapisem): dane klienta z formularza
  const strukt = z.adres_ulica || z.adres_kod || z.adres_miasto;
  const a = strukt ? { punkt: (KOD_PUNKTU.exec(String(z.adres_dostawy || '')) || [])[1] || '', nazwa: '', ...rozbijUlice(`${z.adres_ulica || ''} ${z.adres_nr || ''}`),
    lokal: z.adres_lokal || '', kod: z.adres_kod || '', miasto: z.adres_miasto || '', kraj: z.kraj || '' } : rozbijAdres(z.adres_dostawy, z.kraj || '');
  if (strukt && z.adres_nr) { a.nr = z.adres_nr; a.ulica = z.adres_ulica || a.ulica; }
  const kur = kurierZ(z);
  const pam = pamiec();
  const kluczP = kluczPrzewoznika(z);
  const karton = pam.karton === '' ? null : (KARTONY.find(x => x.id === pam.karton) || KARTONY[1]);
  const wym = karton ? { rodzaj: karton.rodzaj, d: karton.d, s: karton.s, w: karton.w, kg: pam.kg?.[karton.id] ?? karton.kg }
    : { rodzaj: pam.rodzaj || 'paczka', d: pam.d || '', s: pam.s || '', w: pam.w || '', kg: pam.kg?.[''] ?? '' };
  const mag = magazynZam(z) === 'GR' ? 'GR' : 'INC';
  let platnosci = [];
  try { platnosci = JSON.parse(z.platnosci || '[]'); } catch { /* brak */ }
  const pobranie = platnosci.filter(p => p.forma === POBRANIE).reduce((s, p) => s + num(p.kwota), 0);
  const tel = String(k?.telefon || '').replace(/[\s\-().]/g, '');
  // kraj: z zamówienia / adresu, a gdy brak – z kodu paczkomatu za granicą (FR034961) albo z numeru kierunkowego telefonu
  if (!a.kraj) a.kraj = (/^([A-Z]{2})\d{5,}/.exec(a.punkt || '') || [])[1] || PREFIKSY.find(([p]) => tel.replace(/^00/, '+').startsWith(p))?.[1] || 'PL';
  if (a.kraj === 'PL' && /^\d{5}$/.test(a.kod)) a.kod = a.kod.slice(0, 2) + '-' + a.kod.slice(2);
  return {
    mag, karton: karton ? karton.id : '', ...wym, ksztalt: pam.ksztalt || 'standardowa',
    zawartosc: pam.zawartosc || 'rękodzieło', nadanie: pam.nadanie?.[mag] || 'odbior przez kuriera', doreczenie: pam.doreczenie?.[kluczP] || kur.doreczenie,
    kurier: pam.kurier?.[kluczP] || kur.kurier,
    odbiorca: k?.nazwa || a.nazwa || '', firma: '', ulica: a.ulica, nr: a.nr, lokal: a.lokal, kraj: a.kraj || 'PL', kod: a.kod, miasto: a.miasto,
    email: k?.email || '', telefon: (a.kraj || 'PL') === 'PL' ? tel.replace(/^(\+48|0048)/, '') : tel, punkt: z.punkt_odbioru || a.punkt,
    data: nastepnyDzienRoboczy(), od: pam.od || '09:00', do: pam.do || '16:00',
    pobranie: pobranie > 0 ? String(pobranie) : '', ubezpieczenie: pobranie > 0 ? String(pobranie) : '', ostroznie: Boolean(pam.ostroznie), weekend: Boolean(pam.weekend),
    nadawca: nadawcaDla(mag),
  };
}

function braki(f) {
  const m = [];
  const wym = { odbiorca: 'odbiorca', ulica: 'ulica', nr: 'nr budynku', kod: 'kod pocztowy', miasto: 'miasto', kraj: 'kraj', telefon: 'telefon odbiorcy', email: 'e-mail odbiorcy', kurier: 'kurier' };
  Object.entries(wym).forEach(([k, e]) => { if (!String(f[k] || '').trim()) m.push(e); });
  ['d', 's', 'w', 'kg'].forEach(k => { if (!(num(String(f[k]).replace(',', '.')) > 0)) m.push({ d: 'długość', s: 'szerokość', w: 'wysokość', kg: 'waga' }[k]); });
  if (f.doreczenie === 'punkt odbioru' && !String(f.punkt || '').trim()) m.push('kod punktu odbioru');
  if (f.nadanie === 'odbior przez kuriera' && !f.data) m.push('data odbioru');
  const n = f.nadawca;
  Object.entries({ nazwa: 'nadawca – imię i nazwisko', ulica: 'nadawca – ulica', nr: 'nadawca – nr budynku', kod: 'nadawca – kod', miasto: 'nadawca – miasto', email: 'nadawca – e-mail', telefon: 'nadawca – telefon' })
    .forEach(([k, e]) => { if (!String(n[k] || '').trim()) m.push(e); });
  return m;
}

const liczbaCsv = v => { const n = num(String(v ?? '').replace(',', '.')); return isFinite(n) && String(v ?? '').trim() !== '' ? String(Math.round(n * 100) / 100) : ''; };
const pole = v => String(v ?? '').replace(/[;\r\n]+/g, ' ').replace(/"/g, "'").trim();

/** Wiersz CSV (w kolejności nagłówka BL Paczki). */
export function wierszCsv(f) {
  const n = f.nadawca, odbior = f.nadanie === 'odbior przez kuriera';
  return [f.rodzaj, liczbaCsv(f.d), liczbaCsv(f.s), liczbaCsv(f.w), liczbaCsv(f.kg), f.ksztalt, f.zawartosc, f.nadanie, f.doreczenie,
    f.odbiorca, f.firma, f.ulica, f.nr, f.lokal, String(f.kraj || '').toUpperCase(), f.kod, f.miasto, f.email, f.telefon, String(f.kurier || '').toLowerCase(),
    n.nazwa, n.firma, n.ulica, n.nr, n.lokal, n.kod, n.miasto, n.email, n.telefon,
    odbior ? f.data : '', odbior ? f.od : '', odbior ? f.do : '', f.doreczenie === 'punkt odbioru' ? f.punkt : '',
    liczbaCsv(f.ubezpieczenie), liczbaCsv(f.pobranie), f.weekend ? 'tak' : '', f.ostroznie ? 'tak' : '', '', '', ''].map(pole).join(';');
}
export const trescCsv = wiersze => [NAGLOWEK.join(';'), ...wiersze].join('\n') + '\n';

function pobierz(nazwa, tekst) {
  const url = URL.createObjectURL(new Blob([new TextEncoder().encode(tekst)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = nazwa; a.style.display = 'none';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const opcje = (lista, v) => lista.map(([w, e]) => `<option value="${esc(w)}"${w === v ? ' selected' : ''}>${esc(e)}</option>`).join('');
const inp = (nazwa, etyk, v, extra = '') => `<label class="pole"><span class="etykieta">${etyk}</span><input name="${nazwa}" value="${esc(v ?? '')}" autocomplete="off" ${extra}></label>`;

function htmlOkna(z, f, bl = []) {
  const n = f.nadawca;
  const prod = (z._pozycje || pozycjeZamowienia(z.id)).filter(p => !czyTransport(p.symbol) && !String(p.status || '').startsWith('usuni'));
  return `<div class="kurier-okno">
    ${bl.length ? `<p class="blad" role="alert"><b>Uzupełnij:</b> ${bl.map(esc).join(', ')}.</p>` : ''}
    <p class="podpowiedz">${esc(z._szkic ? 'nowe zamówienie (jeszcze niezapisane)' : z.id)} · ${esc(z.dostawa || z.przewoznik || 'wysyłka')} · ${prod.map(p => `${esc(p.nazwa)} ×${esc(String(p.ilosc))}`).join(', ')}</p>
    ${z.adres_dostawy ? `<p class="podpowiedz kurier-adres">Adres z zamówienia: ${esc(z.adres_dostawy).replace(/\n/g, '<br>')}</p>` : ''}
    <h3>Odbiorca</h3>
    <div class="pola kurier-pola">
      ${inp('odbiorca', 'Imię i nazwisko', f.odbiorca)}${inp('firma', 'Firma', f.firma)}
      ${inp('ulica', 'Ulica', f.ulica)}${inp('nr', 'Nr budynku', f.nr)}${inp('lokal', 'Nr mieszkania', f.lokal)}
      ${inp('kod', 'Kod pocztowy', f.kod)}${inp('miasto', 'Miasto', f.miasto)}${inp('kraj', 'Kraj (ISO, np. PL, DE)', f.kraj, 'maxlength="2"')}
      ${inp('email', 'E-mail', f.email, 'type="email"')}${inp('telefon', 'Telefon', f.telefon, 'type="tel"')}
    </div>
    <div class="pola kurier-pola kurier-dostawa">
      <label class="pole"><span class="etykieta">Przewoźnik (kurier w BL Paczce)</span><select name="kurier">${(KURIERZY.includes(f.kurier) || !f.kurier ? KURIERZY : [f.kurier, ...KURIERZY])
        .map(k => `<option value="${esc(k)}"${k === f.kurier ? ' selected' : ''}>${esc(NAZWY_KURIEROW[k] || k)}</option>`).join('')}${f.kurier ? '' : '<option value="" selected>– wybierz –</option>'}</select></label>
      <label class="pole"><span class="etykieta">Doręczenie</span><select name="doreczenie">${opcje(DORECZENIE, f.doreczenie)}</select></label>
      ${inp('punkt', 'Punkt odbioru / paczkomat (kod)', f.punkt, 'autocapitalize="characters" placeholder="np. KUT053, FR034961"')}
    </div>
    <h3>Przesyłka</h3>
    <div class="pola kurier-pola">
      <label class="pole"><span class="etykieta">Karton</span><select name="karton">${KARTONY.map(k => `<option value="${k.id}"${k.id === f.karton ? ' selected' : ''}>${esc(k.nazwa)}</option>`).join('')}<option value=""${!f.karton ? ' selected' : ''}>własne wymiary</option></select></label>
      ${inp('d', 'Długość cm', f.d, 'inputmode="decimal"')}${inp('s', 'Szerokość cm', f.s, 'inputmode="decimal"')}${inp('w', 'Wysokość cm', f.w, 'inputmode="decimal"')}
      ${inp('kg', 'Waga kg', f.kg, 'inputmode="decimal"')}
      <label class="pole"><span class="etykieta">Rodzaj</span><select name="rodzaj">${opcje([['paczka', 'paczka'], ['koperta', 'koperta'], ['paleta', 'paleta']], f.rodzaj)}</select></label>
      <label class="pole"><span class="etykieta">Kształt</span><select name="ksztalt">${opcje([['standardowa', 'standardowa'], ['niestandardowa', 'niestandardowa']], f.ksztalt)}</select></label>
      ${inp('zawartosc', 'Zawartość', f.zawartosc)}
      <label class="pole"><span class="etykieta">Nadanie</span><select name="nadanie">${opcje(NADANIE, f.nadanie)}</select></label>
      ${inp('data', 'Data odbioru', f.data, 'type="date"')}${inp('od', 'Odbiór od', f.od, 'type="time"')}${inp('do', 'Odbiór do', f.do, 'type="time"')}
      ${inp('pobranie', 'Pobranie zł', f.pobranie, 'inputmode="decimal" placeholder="—"')}${inp('ubezpieczenie', 'Ubezpieczenie zł', f.ubezpieczenie, 'inputmode="decimal" placeholder="—"')}
      <label class="pole kurier-chk"><input type="checkbox" name="ostroznie" ${f.ostroznie ? 'checked' : ''}> Ostrożnie</label>
      <label class="pole kurier-chk"><input type="checkbox" name="weekend" ${f.weekend ? 'checked' : ''}> Paczka w weekend</label>
    </div>
    <h3>Nadawca – magazyn ${esc(f.mag === 'GR' ? 'GR (Grażynka)' : 'INC (Elsterska)')} <small>(zapamiętuje się)</small></h3>
    <div class="pola kurier-pola">
      ${inp('n_nazwa', 'Imię i nazwisko', n.nazwa)}${inp('n_firma', 'Firma', n.firma)}${inp('n_ulica', 'Ulica', n.ulica)}${inp('n_nr', 'Nr budynku', n.nr)}
      ${inp('n_lokal', 'Nr lokalu', n.lokal)}${inp('n_kod', 'Kod pocztowy', n.kod)}${inp('n_miasto', 'Miasto', n.miasto)}${inp('n_email', 'E-mail', n.email, 'type="email"')}
      ${inp('n_telefon', 'Telefon', n.telefon, 'type="tel"')}
    </div>
  </div>`;
}

function zFormularza(f) {
  const v = n => document.querySelector(`.kurier-okno [name="${n}"]`);
  const t = n => String(v(n)?.value ?? '').trim();
  const kar = t('karton');
  const nowy = { ...f };
  ['odbiorca', 'firma', 'ulica', 'nr', 'lokal', 'kod', 'miasto', 'email', 'telefon', 'd', 's', 'w', 'kg', 'rodzaj', 'ksztalt', 'zawartosc', 'kurier', 'doreczenie',
    'punkt', 'nadanie', 'data', 'od', 'do', 'pobranie', 'ubezpieczenie'].forEach(k => { nowy[k] = t(k); });
  nowy.kraj = t('kraj').toUpperCase();
  nowy.telefon = t('telefon').replace(/[\s\-().]/g, '');
  nowy.punkt = t('punkt').toUpperCase();
  nowy.ostroznie = Boolean(v('ostroznie')?.checked); nowy.weekend = Boolean(v('weekend')?.checked);
  nowy.karton = kar;
  nowy.nadawca = Object.fromEntries(['nazwa', 'firma', 'ulica', 'nr', 'lokal', 'kod', 'miasto', 'email', 'telefon'].map(k => [k, t('n_' + k)]));
  return nowy;
}

// zmiana kartonu w oknie → wymiary i waga z kartonu
if (typeof document !== 'undefined') document.addEventListener('change', e => {
  const sel = e.target.closest?.('.kurier-okno select[name="karton"]');
  if (!sel) return;
  const k = KARTONY.find(x => x.id === sel.value);
  if (!k) return;
  const ust = (n, v) => { const i = document.querySelector(`.kurier-okno [name="${n}"]`); if (i) i.value = v; };
  ust('d', k.d); ust('s', k.s); ust('w', k.w); ust('kg', pamiec().kg?.[k.id] ?? k.kg); ust('rodzaj', k.rodzaj);
});

/** Zapis wpisanych wartości: przy zamówieniu (ZAMOWIENIA.kurier_csv) i jako domyślne na następne razy (USTAWIENIA „kurier:domyslne”). */
async function zapamietaj(z, f) {
  const p = pamiec();
  const kluczP = kluczPrzewoznika(z);
  Object.assign(p, { karton: f.karton, zawartosc: f.zawartosc, od: f.od, do: f.do, ksztalt: f.ksztalt, ostroznie: f.ostroznie, weekend: f.weekend });
  if (!f.karton) Object.assign(p, { rodzaj: f.rodzaj, d: f.d, s: f.s, w: f.w });
  p.kg = { ...(p.kg || {}), [f.karton]: f.kg };
  p.kurier = { ...(p.kurier || {}), [kluczP]: f.kurier };
  p.doreczenie = { ...(p.doreczenie || {}), [kluczP]: f.doreczenie };
  p.nadanie = { ...(p.nadanie || {}), [f.mag]: f.nadanie };
  p.nadawcy = { ...(p.nadawcy || {}), [f.mag]: f.nadawca };
  try { localStorage.setItem(KLUCZ, JSON.stringify(p)); } catch { /* bez znaczenia */ }
  const { nadawcy, ...wspolne } = p;
  const wiersze = [{ id: 'kurier:domyslne', tresc: JSON.stringify(wspolne), opis: 'CSV BL Paczka – ostatnio używane ustawienia (karton, waga, kurier, nadanie)' }];
  if (JSON.stringify(f.nadawca) !== ustawienieTekst('nadawca:' + f.mag)) {
    wiersze.push({ id: 'nadawca:' + f.mag, tresc: JSON.stringify(f.nadawca), opis: `Nadawca przesyłek (CSV BL Paczka) – magazyn ${f.mag}` });
  }
  const { nadawca, ...bezNadawcy } = f;   // nadawca jest wspólny dla magazynu – przy zamówieniu tylko jego dane przesyłki
  // szkic (zamówienie jeszcze niezapisane): dane przesyłki trafią do zamówienia przy jego zapisie
  const paczki = [{ karta: 'USTAWIENIA', wiersze }];
  if (!z._szkic) paczki.push({ karta: 'ZAMOWIENIA', wiersze: [{ ...z, kurier_csv: JSON.stringify({ ...bezNadawcy, nadawca }) }] });
  try {
    await sync.zapisz(paczki);
    await wczytaj();
  } catch { /* zostaje w kolejce */ }
}

const NAZWY_KRAJOW = { PL: 'Polska', DE: 'Deutschland', FR: 'France', ES: 'España', IT: 'Italia', NL: 'Nederland', BE: 'Belgique', AT: 'Österreich', CH: 'Schweiz',
  GB: 'United Kingdom', IE: 'Ireland', PT: 'Portugal', CZ: 'Česko', SK: 'Slovensko', DK: 'Danmark', SE: 'Sverige', NO: 'Norge', FI: 'Suomi', LT: 'Lietuva', LV: 'Latvija',
  EE: 'Eesti', HU: 'Magyarország', LU: 'Luxembourg', SI: 'Slovenija', HR: 'Hrvatska', RO: 'România', BG: 'България', GR: 'Ελλάδα' };
/** Adres jednym tekstem do zamówienia (z formularza BL Paczki). */
export const adresTekstem = f => [`${f.ulica || ''} ${f.nr || ''}${f.lokal ? '/' + f.lokal : ''}`.trim(), `${f.kod || ''} ${f.miasto || ''}`.trim(),
  f.kraj && f.kraj !== 'PL' ? (NAZWY_KRAJOW[f.kraj] || f.kraj) : ''].filter(Boolean).join(', ');
/** Kurier BL Paczki → przewoźnik w zamówieniu. */
export const przewoznikZKuriera = (kurier, kraj) => ({ paczkomaty: 'InPost', inpost: kraj && kraj !== 'PL' ? 'InPost International' : 'InPost', pocztex: 'Poczta Polska',
  dpd: 'DPD', dhl: 'DHL', gls: 'GLS', ups: 'UPS', fedex: 'FedEx', orlen: 'Orlen Paczka' })[String(kurier || '').toLowerCase()] || 'Inny';

/** Okno eksportu dla jednego zamówienia wysyłkowego → plik CSV dla BL Paczki. */
export async function eksportKuriera(z) {
  let f = daneStartowe(z);
  let bl = [];
  for (;;) {
    const odp = await okno('CSV dla kuriera (BL Paczka)', htmlOkna(z, f, bl),
      [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Zapisz bez pobierania', wartosc: 'zapisz', klasa: 'drugorzedny' }, { etykieta: 'Pobierz CSV', wartosc: true, klasa: 'glowny' }]);
    if (!odp) return false;
    f = zFormularza(f);
    if (odp === 'zapisz') { await zapamietaj(z, f); toast(z._szkic ? 'Dane przesyłki wpisane do zamówienia.' : 'Zapisane – następnym razem te wartości będą wpisane.', 'ok'); return z._szkic ? f : false; }
    bl = braki(f);
    if (bl.length) {
      const dalej = await okno('Brakuje danych', `<p>BL Paczka może odrzucić przesyłkę. Brakuje: <b>${bl.map(esc).join(', ')}</b>.</p>`,
        [{ etykieta: 'Uzupełnię', wartosc: false, klasa: 'glowny' }, { etykieta: 'Pobierz mimo to', wartosc: true, klasa: 'drugorzedny' }]);
      if (!dalej) continue;
    }
    const plik = `bl-paczka-${z._szkic ? (f.odbiorca || 'przesylka').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) : z.id}.csv`;
    pobierz(plik, trescCsv([wierszCsv(f)]));
    await zapamietaj(z, f);
    toast(`Pobrano ${plik} – zaimportuj go w BL Paczce.`, 'ok', 6000);
    return z._szkic ? f : true;
  }
}
