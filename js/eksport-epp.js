// Eksport zamówień do pliku EPP dla Subiekta GT (Operacje → Odbierz z… → Plik EDI++ → „Dodaj na podstawie”).
// Subiekt nadaje własny numer paragonu; numer zamówienia ze Stoiska trafia do Uwag paragonu.
// Zamówienie z produktami INCO i OFI daje dwa dokumenty: paragon INCO i – dla OFI – paragon albo RW (uszkodzenie).

import { dane, liczbaZamowienia, klient, pozycjeZamowienia, produktSymbolu, telefonE164, podmiotPozycji } from './dane.js';
import { platnosciZamowienia } from './wiadomosc.js';
import { ustawienia } from './api.js';
import { czyTransport, SYMBOL_TRANSPORTU, STATUSY, magazynZam, grupaSymbolu, kartotekaSpoza } from './konfiguracja.js';
import { trescEpp, trescEppMM, naCp1250, FIRMA_INCO } from './epp.js';
import { num, dataLok } from './util.js';
import * as sync from './sync.js';

const FIRMY = { INCO: FIRMA_INCO, OFI: { ...FIRMA_INCO, symbol: 'OFI', nazwa: 'OFI_OneRiver' } };
const VAT = 23; // wszystkie pozycje cennika mają 23% (sprawdzone w „Cennik OneRiver”)

const symbolKontrahenta = k => {
  const tel = telefonE164(k.telefon);
  if (tel) return ('ST' + tel.replace(/\D/g, '')).slice(0, 20);
  return ('ST' + String(k.id).replace(/[^A-Za-z0-9]/g, '')).slice(0, 20);
};

function adres(k) {
  const a = String(k.adres || '').replace(/\s*\n\s*/g, ', ').trim();
  // adres paczkomatu (np. „WAWR01BAPP, Wawrochy 5d, …”) to nie adres klienta
  if (/^[A-Z]{3,}\d{2,}[A-Z0-9]*\b/.test(a)) return { ulica: '', kod: '', miasto: '' };
  const m = /^(.*?)[,\s]*(\d{2}-\d{3})\s+(.+)$/.exec(a);
  return m ? { ulica: m[1].trim(), kod: m[2], miasto: m[3].trim() } : { ulica: a, kod: '', miasto: '' };
}

/** Sposób wysłania części OFI do Subiekta: „RW” (rozchód wewnętrzny – uszkodzenie) albo „PA” (paragon). Pamiętany na urządzeniu. */
const KLUCZ_OFI = 'or-stoisko-ofi-epp';
export const ofiJako = () => { try { return localStorage.getItem(KLUCZ_OFI) === 'PA' ? 'PA' : 'RW'; } catch { return 'RW'; } };
export const ustawOfiJako = v => { try { localStorage.setItem(KLUCZ_OFI, v === 'PA' ? 'PA' : 'RW'); } catch { /* bez znaczenia */ } };

function pozycjaEpp(p, podmiot) {
  const ilosc = num(p.ilosc) || 1;
  const cena = Math.round((num(p.wartosc) / ilosc || num(p.cena)) * 100) / 100;
  if (czyTransport(p.symbol)) return { symbol: SYMBOL_TRANSPORTU, nazwa: 'Transport', typ: 'usługa', jm: 'szt.', ilosc, cena, vat: VAT, cenaCennik: cena };
  const g = grupaSymbolu(p.symbol);
  if (g) return { ...kartotekaSpoza(g, podmiot), ilosc, cena, vat: VAT };   // kartoteka zbiorcza, cena z paragonu
  const k = produktSymbolu(p.symbol);
  return { symbol: String(p.symbol), nazwa: k?.nazwa || p.nazwa, typ: k?.rodzaj || 'towar', grupa: k?.grupa || '', jm: p.jm || k?.jm || 'szt.',
    ilosc, cena, vat: VAT, cenaCennik: num(p.cena_cennik) || k?.cena || cena };
}

/**
 * Zamówienie → dokumenty dla generatora EPP: osobno INCO (paragon) i OFI (paragon albo RW – uszkodzenie),
 * albo komunikat, dlaczego się nie da. Transport idzie z częścią INCO (gdy jej nie ma – z OFI; przy RW zostaje poza Subiektem).
 * Wynik: { dokumenty: [{ podmiot, typ: 'PA'|'RW', magazyn, dokument }] } albo { blad }.
 */
export function dokumentyZamowienia(z, jakOfi = ofiJako()) {
  if (z.status === STATUSY.anulowane) return { blad: `${z.id}: zamówienie anulowane.` };
  const poz = pozycjeZamowienia(z.id);
  if (!poz.length) return { blad: `${z.id}: brak pozycji.` };
  const bezSymbolu = poz.filter(p => !String(p.symbol || '').trim());
  if (bezSymbolu.length) return { blad: `${z.id}: pozycja spoza cennika („${bezSymbolu[0].nazwa}”) bez grupy – otwórz zamówienie, Edytuj i wybierz grupę w Subiekcie.` };

  const czesci = { INCO: [], OFI: [] };
  const transport = [];
  // zamówienie z formularza: koszt dostawy tylko w nagłówku – na paragon jako pozycja TRAN
  if (!poz.some(p => czyTransport(p.symbol)) && num(z.koszt_dostawy) > 0) transport.push({ symbol: SYMBOL_TRANSPORTU, nazwa: 'Transport', ilosc: 1, cena: num(z.koszt_dostawy), wartosc: num(z.koszt_dostawy) });
  poz.forEach(p => { const pod = podmiotPozycji(p, z.podmiot); if (pod) czesci[pod].push(p); else transport.push(p); });
  if (czesci.INCO.length || !czesci.OFI.length) czesci.INCO.push(...transport); else czesci.OFI.push(...transport);

  const pl = { gotowka: 0, karta: 0 };
  platnosciZamowienia(z).forEach(p => {
    if (p.forma === 'Gotówka') pl.gotowka += p.kwota;
    else if (p.forma === 'Karta') pl.karta += p.kwota;
  });
  const opisPl = platnosciZamowienia(z).map(p => `${p.forma} ${p.kwota.toFixed(2)}${p.zaplacone ? '' : ' (czeka)'}`).join(', ');
  const kl = klient(z.klient_id);
  const kontrahent = kl ? { symbol: symbolKontrahenta(kl), nazwa: kl.nazwa || telefonE164(kl.telefon) || 'Klient Stoiska',
    telefon: kl.telefon || '', email: kl.email || '', ...adres(kl) } : null;
  const data = new Date(String(z.data || dataLok()).slice(0, 10) + 'T12:00:00');
  const dwa = czesci.INCO.length && czesci.OFI.length;
  const wystawca = ustawienia().kto || 'Stoisko';
  const dokumenty = [];

  ['INCO', 'OFI'].forEach(podmiot => {
    const lista = czesci[podmiot];
    if (!lista.length) return;
    const rw = podmiot === 'OFI' && jakOfi === 'RW';
    const towary = rw ? lista.filter(p => !czyTransport(p.symbol)) : lista;
    if (!towary.length) return;
    const pozycje = towary.map(p => pozycjaEpp(p, podmiot));
    const wartoscCzesci = Math.round(lista.reduce((a, p) => a + num(p.wartosc), 0) * 100) / 100;
    const spoza = towary.filter(p => grupaSymbolu(p.symbol)).map(p => `${p.nazwa}${num(p.ilosc) !== 1 ? ' x' + num(p.ilosc) : ''} ${num(p.wartosc).toFixed(2)}${p.uwagi ? ' (' + p.uwagi + ')' : ''}`);
    const pominietyTransport = rw && lista.some(p => czyTransport(p.symbol)) ? `transport ${lista.filter(p => czyTransport(p.symbol)).reduce((a, p) => a + num(p.wartosc), 0).toFixed(2)} poza RW` : '';
    const magazyn = podmiot === 'OFI' ? 'ONE' : (magazynZam(z) === 'ONE' ? 'INC' : magazynZam(z));
    if (rw) {
      const uwagi = [`Uszkodzenie - Stoisko ${z.id}`, `sprzedaz ${wartoscCzesci.toFixed(2)} zl`, spoza.length ? 'spoza cennika: ' + spoza.join('; ') : '', pominietyTransport, z.wydarzenie]
        .filter(Boolean).join(' - ');
      dokumenty.push({ podmiot, typ: 'RW', magazyn, dokument: {
        typ: 'RW', numer: liczbaZamowienia(z.id) || 1, pelnyNumer: String(z.id), data, wystawca,
        podtytul: 'Uszkodzenie', uwagi: uwagi.slice(0, 255), pozycje } });
      return;
    }
    // płatności na miejscu (gotówka, karta) najpierw na paragon INCO, reszta na OFI
    const wartoscPa = Math.round(pozycje.reduce((a, p) => a + p.cena * p.ilosc, 0) * 100) / 100;
    const got = Math.min(pl.gotowka, wartoscPa), kar = Math.min(pl.karta, Math.max(0, wartoscPa - got));
    pl.gotowka -= got; pl.karta -= kar;
    const uwagi = [`Stoisko ${z.id}`, dwa ? `czesc ${podmiot}` : '', spoza.length ? 'spoza cennika: ' + spoza.join('; ') : '', z.wydarzenie,
      z.nr_przesylki ? `${z.przewoznik || 'InPost'} ${z.nr_przesylki}` : '', z.oplaca_odbiorca === 'tak' ? 'przesylke oplaca odbiorca' : '', opisPl].filter(Boolean).join(' - ');
    dokumenty.push({ podmiot, typ: 'PA', magazyn, dokument: {
      numer: liczbaZamowienia(z.id) || 1, pelnyNumer: String(z.id), numerZamowienia: String(z.id), data,
      miejsce: 'Warszawa', kategoria: 'Detal', podtytul: 'Sprzedaz detaliczna', wystawca,
      terminDni: 7, uwagi: uwagi.slice(0, 255), kontrahent, platnosci: { gotowka: Math.round(got * 100) / 100, karta: Math.round(kar * 100) / 100 }, pozycje } });
  });
  if (!dokumenty.length) return { blad: `${z.id}: same pozycje bez towaru (np. tylko transport).` };
  return { dokumenty };
}

export function pobierzPlik(nazwa, bajty) {
  const url = URL.createObjectURL(new Blob([bajty], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url; a.download = nazwa; a.style.display = 'none';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const NAZWY_MAG = { INC: ['Glowny', 'Magazyn glowny'], GR: ['Grazanka', 'Grazanka'], ONE: ['Glowny', 'Magazyn glowny'] };
const czekaj = ms => new Promise(r => setTimeout(r, ms));

/**
 * Tworzy pliki EPP z podanych zamówień – osobno dla INCO i OFI, dla każdego magazynu i rodzaju dokumentu
 * (np. „Stoisko_INCO_PA_INC_…”, „Stoisko_OFI_RW_ONE_…”), pobiera je i zapisuje w zamówieniach datę eksportu
 * (kolumna epp_eksport) oraz sposób dla OFI (epp_ofi). Zwraca { wyeksportowane: [id], bledy: [tekst], pliki: [nazwa] }.
 */
export async function eksportujEpp(ids, jakOfi = ofiJako()) {
  const grupy = new Map(), bledy = [], ok = [];
  ids.map(id => dane.zamowienia.find(z => String(z.id) === String(id))).filter(Boolean)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.id).localeCompare(String(b.id), 'pl', { numeric: true })).forEach(z => {
    const w = dokumentyZamowienia(z, jakOfi);
    if (w.blad) { bledy.push(w.blad); return; }
    w.dokumenty.forEach(d => {
      const klucz = `${d.podmiot}|${d.typ}|${d.magazyn}`;
      if (!grupy.has(klucz)) grupy.set(klucz, []);
      grupy.get(klucz).push(d.dokument);
    });
    ok.push({ z, ofi: w.dokumenty.some(d => d.podmiot === 'OFI') ? jakOfi : '' });
  });
  if (!ok.length) return { wyeksportowane: [], bledy, pliki: [] };
  const kiedy = new Date();
  const znacznik = `${dataLok()}_${String(kiedy.getHours()).padStart(2, '0')}${String(kiedy.getMinutes()).padStart(2, '0')}`;
  const pliki = [];
  for (const [klucz, dok] of grupy) {
    const [podmiot, typ, magazyn] = klucz.split('|');
    const [magazynNazwa, magazynOpis] = NAZWY_MAG[magazyn] || NAZWY_MAG.INC;
    const firma = { ...FIRMY[podmiot], magazyn, magazynNazwa, magazynOpis };
    const nazwa = dok.length === 1 ? `Stoisko_${podmiot}_${typ}_${magazyn}_${dok[0].pelnyNumer}.epp` : `Stoisko_${podmiot}_${typ}_${magazyn}_${znacznik}_${dok.length}szt.epp`;
    const tresc = typ === 'RW' ? trescEppMM(firma, dok, kiedy) : trescEpp(firma, dok, kiedy);
    if (pliki.length) await czekaj(600);   // przeglądarka pobiera kilka plików po kolei
    pobierzPlik(nazwa, naCp1250(tresc));
    pliki.push(nazwa);
  }
  await sync.zapisz([{ karta: 'ZAMOWIENIA', wiersze: ok.map(({ z, ofi }) => ({ ...z, epp_eksport: kiedy.toISOString(), epp_ofi: ofi })) }]);
  return { wyeksportowane: ok.map(({ z }) => z.id), bledy, pliki };
}
