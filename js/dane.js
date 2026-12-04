// Dane w pamięci: zamówienia, klienci, katalog produktów (karta KATALOG z „Cennik OneRiver”),
// wysyłki, grupy cenowe i ceny specjalne. Sprzedaż z Subiekta służy do kolejności „najczęściej sprzedawane”
// i jako zapasowy cennik, gdy KATALOG jest jeszcze pusty.

import * as db from './db.js';
import { ustawienia } from './api.js';
import { num, zaokr, dataLok, dodajDni, normalizuj } from './util.js';
import { KOLEJNOSC_KATEGORII, GRUPY_POZIOMOW, KATEGORIE_FORMULARZA_DOMYSLNE, czyTransport } from './konfiguracja.js';

export const dane = {
  zamowienia: [], pozycje: [], klienci: [], wszyscyKlienci: [], cennik: [], produkty: [], grupy: [], magazyny: [],
  wysylki: [], grupyCenowe: [], cenySpecjalne: [], zKatalogu: false,
  poziomy: [], cenyPoziomow: new Map(), ustawienia: new Map(), stanyZDnia: '',
  instrukcje: [], zapotrzebowania: [], inwentaryzacje: [], wydarzenia: [], listaMailingowa: [], zapisyWydarzen: [],
};

export const PREFIKS_INSTRUKCJI = 'instr:';
// Wydarzenia tworzone w aplikacji Finanse (Budżety → Wydarzenie): wiersze USTAWIENIA z id „wydarzenie:<id>”
// (opis = nazwa, tresc = JSON {od, do, miejsce, podmiot, status}).
export const PREFIKS_WYDARZENIA = 'wydarzenie:';
// Nadchodzące wydarzenia w formularzu listy mailingowej (lista.html): USTAWIENIA id „zapisy:<id>”, opis = nazwa,
// tresc = JSON {od, do, link, opis, pokaz}. Usunięte – pusty opis.
export const PREFIKS_ZAPISOW = 'zapisy:';
const numerZam = id => Number(String(id).split('-').pop()) || 0;   // pozycje: „<zamówienie>-N”
// Numery zamówień: nowe „NNNN-MMRR-KOD” (np. 0007-1226-D9, licznik od 1 co miesiąc), stare „KOD-RRRR-NNNN”.
const NOWY_NUMER = /^(\d{1,6})-(\d{2})(\d{2})-([A-Z][A-Z0-9]{0,3})$/i;
const STARY_NUMER = /^([A-Z0-9]{1,4})-(20\d\d)-(\d{1,6})$/i;
/** Kolejny numer w miesiącu (nowy format) lub w roku (stary). */
export function liczbaZamowienia(id) {
  const s = String(id || ''); const m = s.match(NOWY_NUMER) || s.match(STARY_NUMER);
  return m ? Number(NOWY_NUMER.test(s) ? m[1] : m[3]) : 0;
}
/** Kod urządzenia z numeru zamówienia (D9, T4, W). */
export function kodZamowienia(id) {
  const s = String(id || ''); let m = s.match(NOWY_NUMER); if (m) return m[4].toUpperCase();
  m = s.match(STARY_NUMER); return m ? m[1].toUpperCase() : '';
}
/** Krótki numer do wpisania w tytule przelewu / BLIK-a / Revoluta: „0007” (stary format – cały numer). */
export function krotkiNumer(id) { const m = String(id || '').match(NOWY_NUMER); return m ? m[1] : String(id || ''); }
/** „MMRR” bieżącego miesiąca, np. 1226. */
const miesiacNumeru = (d = dataLok()) => d.slice(5, 7) + d.slice(2, 4);
const prawda = v => v === true || /^(true|tak|1)$/i.test(String(v));
export const aktywny = w => w.aktywna === '' || w.aktywna === undefined || prawda(w.aktywna);
let podpis = '';

const KARTY = ['ZAMOWIENIA', 'ZAMOWIENIA_POZ', 'KLIENCI', 'SPRZEDAZ_SGT', 'SPRZEDAZ_SGT_POZ', 'KATALOG', 'WYSYLKI', 'GRUPY_CENOWE', 'CENY_SPECJALNE',
  'POZIOMY_CENOWE', 'CENY_POZIOMOW', 'USTAWIENIA', 'ZAPOTRZEBOWANIA', 'LISTA_MAILINGOWA'];

/** Wczytuje dane z pamięci urządzenia. Zwraca true, gdy coś się zmieniło od poprzedniego wczytania. */
export async function wczytaj() {
  const karty = await Promise.all(KARTY.map(db.wiersze));
  const nowy = karty.map(l => l.length + ':' + l.reduce((m, w) => (String(w.zmieniono || '') > m ? String(w.zmieniono) : m), '')
    + ':' + l.map(w => w.status || '').join('')).join('|');
  const zmiana = nowy !== podpis;
  podpis = nowy;
  const [z, p, k, dok, poz, kat, wys, gr, cs, pc, cp, us, zp, lm] = karty;
  dane.poziomy = pc.sort((a, b) => num(a.kolejnosc) - num(b.kolejnosc) || String(a.nazwa).localeCompare(String(b.nazwa), 'pl'));
  dane.cenyPoziomow = new Map(cp.filter(c => c.cena !== '' && c.cena != null).map(c => [`${c.poziom_id}|${c.symbol}`, num(c.cena)]));
  dane.ustawienia = new Map(us.map(u => [String(u.id), String(u.tresc ?? '')]));
  // Instrukcje dla Grażynki: wiersze USTAWIENIA z id „instr:…” (opis = tytuł, tresc = treść; usunięte – pusty opis i treść)
  dane.instrukcje = us.filter(u => String(u.id).startsWith(PREFIKS_INSTRUKCJI) && (String(u.opis || '').trim() || String(u.tresc || '').trim()))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  dane.wydarzenia = us.filter(u => String(u.id).startsWith(PREFIKS_WYDARZENIA) && String(u.opis || '').trim()).map(u => {
    let t = {};
    try { t = JSON.parse(u.tresc || '{}'); } catch { /* stary zapis */ }
    return { id: String(u.id).slice(PREFIKS_WYDARZENIA.length), nazwa: String(u.opis).trim(), od: t.od || '', do: t.do || '', miejsce: t.miejsce || '', status: t.status || 'aktywny' };
  }).sort((a, b) => String(a.od || '9').localeCompare(String(b.od || '9')) || a.nazwa.localeCompare(b.nazwa, 'pl'));
  dane.zapisyWydarzen = us.filter(u => String(u.id).startsWith(PREFIKS_ZAPISOW) && String(u.opis || '').trim()).map(u => {
    let t = {};
    try { t = JSON.parse(u.tresc || '{}'); } catch { /* pusty */ }
    return { id: String(u.id).slice(PREFIKS_ZAPISOW.length), nazwa: String(u.opis).trim(), od: t.od || '', do: t.do || '', link: t.link || '',
      opis: t.opis || '', pokaz: t.pokaz !== false, wydarzenie_id: t.wydarzenie_id || '' };
  }).sort((a, b) => String(a.od || '9').localeCompare(String(b.od || '9')));
  dane.listaMailingowa = lm.sort((a, b) => String(b.utworzono || b.data || '').localeCompare(String(a.utworzono || a.data || '')));
  const wgDaty = (a, b) => String(b.utworzono || b.data || '').localeCompare(String(a.utworzono || a.data || ''));
  // karta ZAPOTRZEBOWANIA trzyma też inwentaryzacje (typ „inwentaryzacja”) – Grażynka może do niej zapisywać
  dane.inwentaryzacje = zp.filter(z => z.typ === 'inwentaryzacja').sort(wgDaty);
  dane.zapotrzebowania = zp.filter(z => z.typ !== 'inwentaryzacja').sort(wgDaty);
  dane.zamowienia = z.sort((a, b) => String(b.data).localeCompare(String(a.data)) || String(b.utworzono || '').localeCompare(String(a.utworzono || '')) || liczbaZamowienia(b.id) - liczbaZamowienia(a.id));
  dane.pozycje = p;
  // klienci połączeni z innym (duplikaty) zostają w arkuszu z „polaczony_z”, ale nie ma ich na listach
  dane.wszyscyKlienci = k;
  dane.klienci = k.filter(x => !x.polaczony_z).sort((a, b) => String(a.nazwa || '').localeCompare(String(b.nazwa || ''), 'pl'));
  dane.wysylki = wys.sort((a, b) => num(a.kolejnosc) - num(b.kolejnosc) || String(a.nazwa).localeCompare(String(b.nazwa), 'pl'));
  dane.grupyCenowe = gr.sort((a, b) => num(a.rabat_proc) - num(b.rabat_proc));
  dane.cenySpecjalne = cs;
  zbudujCennik(kat, dok, poz);
  return zmiana;
}

// ───────────────────────── cennik ─────────────────────────

function sprzedazWgSymbolu(dokumenty, pozycje) {
  const daty = new Map();
  const magazyny = new Set();
  dokumenty.forEach(d => {
    if (String(d.status || '').startsWith('usuni')) return;
    daty.set(`${d.podmiot}|${d.dok_id}`, String(d.data || '').slice(0, 10));
    if (d.magazyn) magazyny.add(String(d.magazyn));
  });
  dane.magazyny = [...magazyny].sort((a, b) => a.localeCompare(b, 'pl'));
  const wynik = new Map();
  pozycje.forEach(p => {
    if (String(p.status || '').startsWith('usuni') || !p.symbol) return;
    const data = daty.get(`${p.podmiot}|${p.dok_id}`);
    const ilosc = num(p.ilosc);
    if (!data || ilosc <= 0) return;
    const e = wynik.get(String(p.symbol)) || { sprzedano: 0, sprzedaze: [], nazwa: String(p.nazwa || p.symbol), grupa: String(p.grupa || ''), jm: String(p.jm || 'szt.') };
    e.sprzedano += ilosc;
    e.sprzedaze.push({ data, cena: zaokr(num(p.brutto) / ilosc) });
    wynik.set(String(p.symbol), e);
  });
  return wynik;
}

/** Najczęstsza cena z ostatnich 120 dni sprzedaży – tylko gdy katalogu jeszcze nie ma. */
function cenaZeSprzedazy(e) {
  e.sprzedaze.sort((a, b) => b.data.localeCompare(a.data));
  const granica = dodajDni(e.sprzedaze[0].data, -120);
  const liczniki = new Map();
  e.sprzedaze.filter(s => s.data >= granica && s.cena > 0).forEach((s, i) => {
    const l = liczniki.get(s.cena) || { n: 0, pierwszy: i };
    l.n++;
    liczniki.set(s.cena, l);
  });
  const naj = [...liczniki.entries()].sort((a, b) => b[1].n - a[1].n || a[1].pierwszy - b[1].pierwszy)[0];
  return naj ? naj[0] : 0;
}

/** „Rape Washawa - 12g” → produkt + wariant (tak samo jak skrypt arkusza – dla zapasowego cennika ze sprzedaży). */
function rozbierzNazwe(nazwa) {
  const t = String(nazwa).trim();
  const g = /\s*[-–]\s*(\d+(?:[.,]\d+)?)\s*g\s*$/i.exec(t);
  return g ? { produkt: t.slice(0, g.index).trim(), wariant: g[1].replace('.', ',') + ' g' } : { produkt: t, wariant: '' };
}

const wagaWariantu = w => {
  const n = parseFloat(String(w).replace(',', '.'));
  if (isFinite(n)) return n;
  const r = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'].indexOf(String(w).toUpperCase());
  return r >= 0 ? 1000 + r : 2000;
};

function zbudujCennik(katalog, dokumenty, pozycje) {
  const sprzedaz = sprzedazWgSymbolu(dokumenty, pozycje);
  const aktywne = katalog.filter(w => aktywny(w) && num(w.cena) > 0);
  dane.zKatalogu = aktywne.length > 0;

  if (dane.zKatalogu) {
    dane.cennik = aktywne.map(w => ({
      symbol: String(w.id), nazwa: String(w.nazwa), produkt: String(w.produkt || w.nazwa), wariant: String(w.wariant || ''),
      kategoria: String(w.kategoria || 'Inne'), jm: String(w.jm || 'szt.'), cena: num(w.cena), zdjecie: String(w.zdjecie || ''),
      rodzaj: String(w.rodzaj || ''), grupa: String(w.grupa || ''),
      ukryty: prawda(w.ukryty), sprzedano: sprzedaz.get(String(w.id))?.sprzedano || 0,
      stan: w.stan === '' || w.stan == null ? null : num(w.stan),
      stanGr: w.stan_gr === '' || w.stan_gr == null ? null : num(w.stan_gr),
      stanInc: w.stan_inc === '' || w.stan_inc == null ? null : num(w.stan_inc),
      podmioty: String(w.podmioty || ''),
    }));
    dane.stanyZDnia = String(aktywne.find(w => w.stan_z_dnia)?.stan_z_dnia || '');
  } else {
    dane.cennik = [...sprzedaz.entries()].map(([symbol, e]) => {
      const r = rozbierzNazwe(e.nazwa);
      return { symbol, nazwa: e.nazwa, produkt: r.produkt, wariant: r.wariant, kategoria: e.grupa || 'Inne', jm: e.jm,
        cena: cenaZeSprzedazy(e), zdjecie: '', ukryty: false, sprzedano: e.sprzedano, stan: null, stanGr: null };
    }).filter(p => p.cena > 0);
  }

  // produkty: warianty (gramatura, rozmiar) razem; bez wariantu – każdy symbol osobno
  const mapa = new Map();
  dane.cennik.forEach(c => {
    const klucz = c.wariant ? `${c.kategoria}|${c.produkt}` : `${c.kategoria}|${c.produkt}|${c.symbol}`;
    const p = mapa.get(klucz) || { klucz, produkt: c.produkt, kategoria: c.kategoria, warianty: [], sprzedano: 0, zdjecie: '' };
    p.warianty.push(c);
    p.sprzedano += c.sprzedano;
    if (!p.zdjecie && c.zdjecie) p.zdjecie = c.zdjecie;
    mapa.set(klucz, p);
  });
  dane.produkty = [...mapa.values()].map(p => {
    p.warianty.sort((a, b) => wagaWariantu(a.wariant) - wagaWariantu(b.wariant));
    p.szukaj = normalizuj([p.produkt, p.kategoria, ...p.warianty.map(w => w.symbol + ' ' + w.nazwa + ' ' + (w.wariant || ''))].join(' '));
    p.szukaj += ' ' + p.szukaj.replace(/(\d)\s+(g|ml|kg|cm|szt)\b/g, '$1$2');
    p.nazwaSzuk = normalizuj(p.produkt);
    return p;
  }).sort((a, b) => b.sprzedano - a.sprzedano || a.produkt.localeCompare(b.produkt, 'pl'));

  const kat = new Set(dane.produkty.map(p => p.kategoria));
  dane.grupy = [...KOLEJNOSC_KATEGORII.filter(k => kat.has(k)), ...[...kat].filter(k => !KOLEJNOSC_KATEGORII.includes(k)).sort((a, b) => a.localeCompare(b, 'pl'))];
}

export function szukajProduktow(tekst, kategoria, limit = 30) {
  const slowa = normalizuj(tekst).split(/\s+/).filter(Boolean);
  const ocena = p => {
    if (!slowa.length) return 0;
    let o = 0;
    if (p.nazwaSzuk.startsWith(slowa[0])) o += 4;
    else if (p.nazwaSzuk.split(/\s+/).some(w => w.startsWith(slowa[0]))) o += 2;
    o += slowa.filter(s => p.nazwaSzuk.includes(s)).length;
    return o;
  };
  return dane.produkty
    .filter(p => (!kategoria || p.kategoria === kategoria) && slowa.every(s => p.szukaj.includes(s)))
    .map(p => [ocena(p), p]).sort((a, b) => b[0] - a[0] || a[1].produkt.localeCompare(b[1].produkt, 'pl'))
    .slice(0, limit).map(x => x[1]);
}

export const produktSymbolu = symbol => dane.cennik.find(p => p.symbol === symbol);

// ───────────────────────── ceny klienta ─────────────────────────

export const grupaCenowa = id => dane.grupyCenowe.find(g => String(g.id) === String(id) || String(g.nazwa) === String(id));

/** Rabat klienta w %: jego własny, a gdy go nie ma – rabat grupy cenowej. */
export function rabatKlienta(k) {
  if (!k) return 0;
  if (num(k.rabat_proc) > 0) return num(k.rabat_proc);
  const g = grupaCenowa(k.grupa);
  return g && aktywny(g) ? num(g.rabat_proc) : 0;
}

export const cenySpecjalneKlienta = id => dane.cenySpecjalne.filter(c => String(c.klient_id) === String(id) && aktywny(c) && c.cena !== '');

export const poziom = id => dane.poziomy.find(p => String(p.id) === String(id));
export const poziomyGrupy = grupa => dane.poziomy.filter(p => String(p.grupa) === grupa);
export const cenaPoziomu = (poziomId, symbol) => dane.cenyPoziomow.get(`${poziomId}|${symbol}`);

/** Poziom klienta dla produktu (po kategorii produktu: Rapé → poziom_rape, Zielarnia → poziom_zielarnia). */
export function poziomKlienta(k, symbol) {
  const g = GRUPY_POZIOMOW[produktSymbolu(symbol)?.kategoria];
  if (!k || !g || !k['poziom_' + g]) return null;
  const p = poziom(k['poziom_' + g]);
  return p && aktywny(p) ? p : null;
}

/**
 * Cena dla klienta: cena specjalna produktu → cena z poziomu klienta (Rapé / Zielarnia) → rabat klienta → rabat grupy
 * → cena katalogowa. Tak samo liczy skrypt arkusza w formularzu.
 */
export function cenaKlienta(k, symbol, cenaKatalogowa) {
  if (!k) return cenaKatalogowa;
  const spec = cenySpecjalneKlienta(k.id).find(c => String(c.symbol) === String(symbol));
  if (spec) return num(spec.cena);
  const p = poziomKlienta(k, symbol);
  if (p) { const c = cenaPoziomu(p.id, symbol); if (c !== undefined) return c; }
  const r = rabatKlienta(k);
  return r > 0 ? zaokr(cenaKatalogowa * (1 - r / 100)) : cenaKatalogowa;
}

export function opisCenKlienta(k) {
  if (!k) return '';
  const r = rabatKlienta(k);
  const g = grupaCenowa(k.grupa);
  const spec = cenySpecjalneKlienta(k.id).length;
  const poz = Object.values(GRUPY_POZIOMOW).map(gr => poziom(k['poziom_' + gr])).filter(Boolean).map(p => p.nazwa);
  return [...poz, g ? `grupa ${g.nazwa}` : '', r ? `rabat ${String(r).replace('.', ',')}%` : '', spec ? `${spec} cen specjalnych` : ''].filter(Boolean).join(' · ');
}

/** Wartość z karty USTAWIENIA (pusty tekst, gdy brak). */
export const ustawienieTekst = id => dane.ustawienia.get(id) ?? '';

// ───────────────────────── podmioty: INCO i OFI w jednym zamówieniu ─────────────────────────
// Każda pozycja należy do jednego podmiotu: kartoteka zbiorcza – z przedrostka (INCO_…, OFI_…), produkt z katalogu –
// OFI, gdy jest tylko w cenniku OFI; produkty z obu cenników i z cennika INCO – INCO (tam jest ich stan).
// Transport idzie do INCO, a gdy w zamówieniu są same produkty OFI – do OFI.
const jakoPodmiot = v => (String(v || '').toUpperCase() === 'OFI' ? 'OFI' : 'INCO');
export function podmiotPozycji(p, domyslny = 'INCO') {
  if (czyTransport(p.symbol)) return '';
  const zapisany = String(p.podmiot || '').toUpperCase();
  if (zapisany === 'INCO' || zapisany === 'OFI') return zapisany;
  const m = /^(INCO|OFI)_\d\d_/.exec(String(p.symbol || ''));
  if (m) return m[1];
  const k = produktSymbolu(p.symbol);
  if (k?.podmioty) return /INCO/.test(k.podmioty) ? 'INCO' : 'OFI';
  return jakoPodmiot(domyslny);
}
/** Kwoty zamówienia na podmioty { INCO, OFI } z pozycji ({ symbol, podmiot, wartosc }); transport doliczony jak wyżej. */
export function kwotyPodmiotow(pozycje, domyslny = 'INCO', kosztDostawy = 0) {
  const k = { INCO: 0, OFI: 0 };
  // zamówienia z formularza mają koszt dostawy tylko w nagłówku (bez pozycji TRAN)
  let transport = pozycje.some(p => czyTransport(p.symbol) && p.status !== 'usunięta') ? 0 : num(kosztDostawy);
  pozycje.filter(p => p.status !== 'usunięta').forEach(p => {
    const pod = podmiotPozycji(p, domyslny);
    if (pod) k[pod] += num(p.wartosc); else transport += num(p.wartosc);
  });
  if (k.OFI > 0 && !(k.INCO > 0)) k.OFI += transport; else k.INCO += transport;
  return { INCO: zaokr(k.INCO), OFI: zaokr(k.OFI) };
}
/** Kwoty podmiotów zapisanego zamówienia. */
export const kwotyPodmiotowZamowienia = z => kwotyPodmiotow(pozycjeZamowienia(z.id), z.podmiot, z.koszt_dostawy);
/** Podział kwoty do zapłaty: część zapłacona na miejscu idzie najpierw na INCO, reszta OFI – na konto firmowe. */
export function doZaplatyPodmiotow(kwoty, doZaplaty) {
  const ofi = zaokr(Math.max(0, Math.min(kwoty.OFI, doZaplaty)));
  return { INCO: zaokr(Math.max(0, doZaplaty - ofi)), OFI: ofi };
}
/** Konto firmowe do przelewów za produkty OFI (karta USTAWIENIA, wspólne dla urządzeń) albo null, gdy nie ustawione. */
export function kontoOfi() {
  const konto = String(ustawienieTekst('konto_ofi') || '').replace(/\s+/g, '');
  if (!/^\d{26}$/.test(konto)) return null;
  return { konto: konto.replace(/^(\d{2})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})$/, '$1 $2 $3 $4 $5 $6 $7'),
    odbiorca: String(ustawienieTekst('odbiorca_ofi') || 'ONE RIVER sp. z o.o.'), adres: String(ustawienieTekst('adres_ofi') || '') };
}

export function kategorieFormularza() {
  const t = dane.ustawienia.get('kategorie_formularza');
  return t ? t.split('|').map(s => s.trim()).filter(Boolean) : KATEGORIE_FORMULARZA_DOMYSLNE;
}

// ───────────────────────── wysyłki ─────────────────────────

export const wysylkiAktywne = () => dane.wysylki.filter(aktywny);
export const wysylka = id => dane.wysylki.find(w => String(w.id) === String(id));

export function kosztWysylki(w, wartoscProduktow) {
  if (!w) return 0;
  if (w.darmowa_od !== '' && w.darmowa_od != null && wartoscProduktow >= num(w.darmowa_od)) return 0;
  return num(w.cena);
}

// ───────────────────────── zamówienia ─────────────────────────

export const pozycjeZamowienia = id => dane.pozycje
  .filter(p => String(p.zamowienie_id) === String(id) && !String(p.status || '').startsWith('usuni'))
  .sort((a, b) => numerZam(a.id) - numerZam(b.id));

export const zamowienie = id => dane.zamowienia.find(z => String(z.id) === String(id));
export function klient(id) {
  if (!id) return null;
  let k = dane.klienci.find(x => String(x.id) === String(id));
  // zamówienie wskazuje klienta, którego połączono z innym → pokazujemy tego, z którym go połączono
  for (let i = 0; !k && i < 5; i++) {
    const stary = (dane.wszyscyKlienci || []).find(x => String(x.id) === String(id));
    if (!stary?.polaczony_z) return null;
    id = stary.polaczony_z;
    k = dane.klienci.find(x => String(x.id) === String(id));
  }
  return k || null;
}

// ───────────────────────── podpowiedzi i duplikaty klientów ─────────────────────────

/** Nazwa do porównań: małe litery, bez ogonków, kropek i podwójnych spacji („Ołtarzewska” = „oltarzewska”). */
export const kluczNazwy = n => normalizuj(n).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const ileZamowienKlienta = () => {
  const m = new Map();
  dane.zamowienia.forEach(z => m.set(String(z.klient_id), (m.get(String(z.klient_id)) || 0) + 1));
  return m;
};

/** Klienci pasujący do wpisanego tekstu (nazwa, telefon, e-mail) – najpierw ci, których nazwa zaczyna się od tekstu. */
export function podpowiedziKlientow(tekst, { limit = 5, filtr = null } = {}) {
  const t = kluczNazwy(tekst);
  const cyfry = String(tekst || '').replace(/\D/g, '');
  if (t.length < 2 && cyfry.length < 3) return [];
  const slowa = t.split(' ').filter(Boolean);
  const ile = ileZamowienKlienta();
  return dane.klienci.filter(k => (!filtr || filtr(k)) && (
      (slowa.length && slowa.every(s => kluczNazwy([k.nazwa, k.email].join(' ')).includes(s)))
      || (cyfry.length >= 3 && String(k.telefon || '').replace(/\D/g, '').includes(cyfry))))
    .map(k => ({ k, start: kluczNazwy(k.nazwa).startsWith(t) ? 1 : 0, n: ile.get(String(k.id)) || 0 }))
    .sort((a, b) => b.start - a.start || b.n - a.n || String(a.k.nazwa).localeCompare(String(b.k.nazwa), 'pl'))
    .slice(0, limit).map(x => x.k);
}

/** Ten sam klient po nazwie – tylko gdy telefon i e-mail się nie wykluczają. */
export function klientPoNazwie(nazwa, telefon = '', email = '') {
  const n = kluczNazwy(nazwa);
  if (!n) return null;
  const tel = telefonE164(telefon);
  const em = String(email || '').trim().toLowerCase();
  const ile = ileZamowienKlienta();
  return dane.klienci
    .filter(k => kluczNazwy(k.nazwa) === n
      && !(tel && k.telefon && telefonE164(k.telefon) !== tel)
      && !(em && k.email && String(k.email).trim().toLowerCase() !== em))
    .sort((a, b) => (ile.get(String(b.id)) || 0) - (ile.get(String(a.id)) || 0))[0] || null;
}

function odleglosc(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}

/**
 * Możliwe duplikaty: ten sam telefon albo e-mail, albo prawie ta sama nazwa (różni się wielkością liter, ogonkiem
 * lub jedną literą: „Nieznane” / „Nieznany”), o ile telefony i e-maile się nie wykluczają. Zwraca grupy klientów.
 */
export function duplikatyKlientow() {
  const l = dane.klienci;
  const rodzic = l.map((_, i) => i);
  const znajdz = i => (rodzic[i] === i ? i : (rodzic[i] = znajdz(rodzic[i])));
  const info = l.map(k => ({ n: kluczNazwy(k.nazwa), t: telefonE164(k.telefon), e: String(k.email || '').trim().toLowerCase() }));
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
    const a = info[i], b = info[j];
    const tenSamTel = a.t && a.t === b.t;
    const tenSamMail = a.e && a.e === b.e;
    const sprzeczne = (a.t && b.t && a.t !== b.t) || (a.e && b.e && a.e !== b.e);
    const podobnaNazwa = a.n && b.n && (a.n === b.n || (Math.min(a.n.length, b.n.length) >= 5 && odleglosc(a.n, b.n) <= 1));
    if (tenSamTel || tenSamMail || (podobnaNazwa && !sprzeczne)) rodzic[znajdz(i)] = znajdz(j);
  }
  const grupy = new Map();
  l.forEach((k, i) => { const r = znajdz(i); grupy.set(r, [...(grupy.get(r) || []), k]); });
  return [...grupy.values()].filter(g => g.length > 1);
}

/** Ile zamówień ma klient (do wyboru, którego zostawić przy łączeniu). */
export const zamowieniaKlienta = id => dane.zamowienia.filter(z => String(z.klient_id) === String(id));

const KLUCZ_LICZNIKA = 'or-stoisko-licznik:';

/** Kolejny numer zamówienia: NNNN-MMRR-KOD. Licznik wspólny dla wszystkich urządzeń i zaczyna się od 1 co miesiąc
 *  (najwyższy numer w tym miesiącu + 1); kod urządzenia na końcu sprawia, że numery się nie powtórzą nawet bez internetu. */
export function nastepnyNumer() {
  const { kod } = ustawienia();
  const mies = miesiacNumeru();
  let max = Number(localStorage.getItem(KLUCZ_LICZNIKA + mies)) || 0;
  dane.zamowienia.forEach(z => {
    const m = String(z.id).match(NOWY_NUMER);
    if (m && m[2] + m[3] === mies) max = Math.max(max, Number(m[1]));
  });
  return `${String(max + 1).padStart(4, '0')}-${mies}-${kod}`;
}

export function zapamietajNumer(numer) {
  const m = String(numer).match(NOWY_NUMER);
  if (!m) return;
  const klucz = KLUCZ_LICZNIKA + m[2] + m[3], n = Number(m[1]);
  try { if (n > (Number(localStorage.getItem(klucz)) || 0)) localStorage.setItem(klucz, String(n)); } catch {}
}

/** Urządzenia (inne niż to), które używały już tego kodu – dwa urządzenia z jednym kodem nadałyby te same numery. */
export function kodUzywanyPrzez(kod, kto) {
  const k = String(kod || '').toUpperCase();
  return [...new Set(dane.zamowienia
    .filter(z => kodZamowienia(z.id) === k && z.urzadzenie && String(z.urzadzenie) !== String(kto || ''))
    .map(z => String(z.urzadzenie)))];
}

// ───────────────────────── telefony i kody ─────────────────────────

/** Numer w formacie +48123456789; 9 cyfr bez kierunkowego = Polska. Zły numer → ''. */
export function telefonE164(t) {
  let s = String(t || '').replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (/^\d{9}$/.test(s)) s = '+48' + s;
  if (/^48\d{9}$/.test(s)) s = '+' + s;
  return /^\+\d{8,15}$/.test(s) ? s : '';
}

export function telefonCzytelny(t) {
  const e = telefonE164(t);
  if (!e) return String(t || '');
  if (e.startsWith('+48') && e.length === 12) return e.slice(3).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3');
  return e;
}

export function klientPoTelefonie(t) {
  const e = telefonE164(t);
  return e ? dane.klienci.find(k => telefonE164(k.telefon) === e) : null;
}

/** Kod klienta do formularza: 8 znaków bez łatwych do pomylenia (0/O, 1/I/L). */
export function nowyKodKlienta() {
  const znaki = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const zajete = new Set(dane.klienci.map(k => String(k.kod || '').toUpperCase()));
  for (;;) {
    const los = crypto.getRandomValues(new Uint8Array(8));
    const kod = [...los].map(b => znaki[b % znaki.length]).join('');
    const ladny = kod.slice(0, 4) + '-' + kod.slice(4);
    if (!zajete.has(ladny)) return ladny;
  }
}
