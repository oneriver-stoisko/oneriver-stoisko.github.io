// Ekran „Nowe zamówienie” (#nowe) i edycja zamówienia (#edytuj/<numer>).
// Sprzedaż na miejscu albo wysyłka InPost: zrzuty z aplikacji InPost Mobile wypełniają dane klienta, paczkomat,
// numer przesyłki i kod nadania; transport (domyślnie 12 zł) jest osobną pozycją – trafi na paragon jako usługa.
// Produkty z katalogu (warianty, ceny klienta z poziomów, cena po rabacie), płatność także dzielona
// (np. część gotówką, część BLIK-iem). Zapis działa bez internetu; potem SMS/WhatsApp do klienta i wiadomość do grupy.

import { $, $$, esc, zaokr, kwotaTxt, iloscTxt, liczba, liczbaNaTekst, uuid, dataLok, toast, num, odmiana, okno } from './util.js';
import { htmlPodpowiedzi } from './podpowiedzi.js';
import { dane, wczytaj, szukajProduktow, klientPoNazwie, kluczNazwy, nastepnyNumer, krotkiNumer, zapamietajNumer, klientPoTelefonie, telefonE164, klient as klientId,
  produktSymbolu, cenaKlienta, opisCenKlienta, zamowienie, pozycjeZamowienia, ustawienieTekst, podmiotPozycji, kwotyPodmiotow, doZaplatyPodmiotow, kontoOfi } from './dane.js';
import { ustawienia, gotowe, wywolaj } from './api.js';
import { FORMY, POBRANIE, STATUSY, OSOBY_WYSYLKI, SYMBOL_TRANSPORTU, TRANSPORT_DOMYSLNY, czyTransport, symbolMagazynu, MAGAZYNY, PRZEWOZNICY, PRZEWOZNICY_INNI, MIEDZYNARODOWY, czyInPost } from './konfiguracja.js';
import { rozpoznaj, wariantyPaczkomatu } from './inpost.js';
import { eksportKuriera, adresTekstem, przewoznikZKuriera } from './kurier-csv.js';
import * as sync from './sync.js';
import { linkPlatnosci } from './wiadomosc.js';
import { linkRevolut, GRUPY_SPOZA, grupaSpoza, symbolSpoza, grupaSymbolu } from './konfiguracja.js';

// ───────────────────────── etapy na telefonie ─────────────────────────
// Na telefonie zamówienie przechodzi się krokami (jak u Grażynki); na komputerze i tablecie w poziomie zostaje układ w dwóch kolumnach.
// Wysyłka: najpierw przesyłka (zrzuty z InPost / e-nadawcy), potem produkty, koszyk, klient (sprawdzenie danych ze zrzutów), płatność.
const TELEFON = '(max-width: 899px)';
const naTelefonie = () => window.matchMedia(TELEFON).matches;
const NAZWY_ETAPOW = { przesylka: 'Przesyłka', produkty: 'Produkty', koszyk: 'Koszyk', klient: 'Klient', platnosc: 'Płatność' };
const etapy = () => (s.typ === 'wysylka' ? ['przesylka', 'produkty', 'koszyk', 'klient', 'platnosc'] : ['produkty', 'koszyk', 'klient', 'platnosc']);
const etap = () => (etapy().includes(s.etap) ? s.etap : etapy()[0]);

function htmlEtapow() {
  const l = etapy(), i = l.indexOf(etap());
  return l.map((e, j) => `<li><button type="button" data-akcja="etap" data-etap="${e}" class="${j < i ? 'zrobiony' : j === i ? 'teraz' : ''}" ${j === i ? 'aria-current="step"' : ''}>
    <span>${j < i ? '✓' : j + 1}</span>${esc(NAZWY_ETAPOW[e])}</button></li>`).join('');
}
function htmlPaskaEtapow() {
  const l = etapy(), i = l.indexOf(etap());
  const n = s.koszyk.length;
  const info = `<span class="pe-info">${n ? `${n} ${odmiana(n, 'pozycja', 'pozycje', 'pozycji')}<b>${esc(kwotaTxt(suma()))}</b>` : 'Koszyk pusty'}</span>`;
  const wstecz = i > 0 ? '<button type="button" class="drugorzedny" data-akcja="etap-wstecz">←</button>' : '';
  const dalej = i < l.length - 1
    ? `<button type="button" class="glowny" data-akcja="etap-dalej">Dalej →</button>`
    : '';
  return wstecz + info + dalej;
}
/** Pokazuje tylko części ekranu bieżącego etapu (na telefonie); na komputerze widać wszystko. */
function pokazEtap() {
  const ekran = $('.ekran.nowe');
  if (!ekran) return;
  const tel = naTelefonie();
  ekran.classList.toggle('etapami', tel);
  const e = etap();
  $$('[data-etapy]', ekran).forEach(el => el.classList.toggle('poza-etapem', tel && !el.dataset.etapy.split(' ').includes(e)));
  const ol = $('.etapy-zam'); if (ol) ol.innerHTML = htmlEtapow();
  const pe = $('.pasek-etapow'); if (pe) pe.innerHTML = htmlPaskaEtapow();
}
function idzDoEtapu(e) {
  if (!etapy().includes(e)) return;
  s.etap = e;
  zachowaj();
  pokazEtap();
  window.scrollTo(0, 0);
  if (e === 'produkty' && !s.szukaj) setTimeout(() => $('[data-pole="szukaj"]')?.focus({ preventScroll: true }), 50);
}
window.matchMedia(TELEFON).addEventListener?.('change', () => pokazEtap());

// ───────────────────────── kod QR do zapłaty ─────────────────────────
// Przelew: kod QR w standardzie polskich banków (Związek Banków Polskich) – klient skanuje go w aplikacji banku
// i przelew wypełnia się sam. Drugi kod otwiera stronę z danymi do przelewu i BLIK-a (przyciski „Kopiuj”).
const bezOgonkow = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').replace(/[|]/g, ' ');
function kodPrzelewu(kwota, tytul, platnosc = ustawienia().platnosc) {
  const nrb = String(platnosc.konto || '').replace(/\D/g, '');
  if (nrb.length !== 26 || !(kwota > 0) || kwota > 9999.99) return '';
  const grosze = String(Math.round(kwota * 100)).padStart(6, '0');
  return ['', 'PL', nrb, grosze, bezOgonkow(platnosc.odbiorca).slice(0, 20), bezOgonkow(tytul).slice(0, 32), '', '', ''].join('|');
}
/**
 * Kod QR przelewu SEPA w euro (standard EPC, „GiroCode”) – czytają go aplikacje wielu banków w strefie euro
 * (m.in. Niemcy, Austria, Holandia, Belgia, Finlandia). Konto EUR (IBAN), odbiorca i BIC z Ustawień.
 */
function kodSepa(kwotaEur, tytul) {
  const { platnosc } = ustawienia();
  const iban = String(platnosc.kontoEur || '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban) || !(kwotaEur > 0) || kwotaEur > 999999999.99) return '';
  const nazwa = String(platnosc.odbiorcaEur || platnosc.odbiorca || '').trim().slice(0, 70);
  if (!nazwa) return '';
  return ['BCD', '002', '1', 'SCT', String(platnosc.swift || '').replace(/\s+/g, '').toUpperCase().slice(0, 11), nazwa, iban,
    'EUR' + kwotaEur.toFixed(2), '', '', String(tytul).slice(0, 140)].join('\n');
}

function zaladujQr() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  return new Promise((ok, nie) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/qrcode.js';
    // UTF-8 – polskie litery w nazwie odbiorcy (kod SEPA/EPC wymaga UTF-8)
    sc.onload = () => { if (window.qrcode.stringToBytesFuncs?.['UTF-8']) window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8']; ok(window.qrcode); };
    sc.onerror = () => nie(new Error('Nie udało się wczytać generatora kodów QR.'));
    document.head.appendChild(sc);
  });
}
// Linki (strona płatności, Revolut) z poziomem korekcji L – mniej kwadracików, łatwiej złapać aparatem;
// kody przelewów (polski bank, SEPA) z poziomem M, jak wymagają ich standardy. Margines 4 – „cisza” wokół kodu.
const svgQr = (qr, tekst, poziom = 'M') => { if (qr.stringToBytesFuncs?.['UTF-8']) qr.stringToBytes = qr.stringToBytesFuncs['UTF-8']; const q = qr(0, poziom); q.addData(tekst, 'Byte'); q.make(); return q.createSvgTag({ cellSize: 6, margin: 4, scalable: true }); };
/** Przelewy do zrobienia: jeden na konto z Ustawień albo – gdy w zamówieniu są produkty OFI – osobny na konto firmowe. */
function przelewyDoZaplaty(doZaplaty) {
  const { platnosc } = ustawienia();
  const ofi = kontoOfi();
  const dz = doZaplatyPodmiotow(kwotyKoszyka(), doZaplaty);
  if (s.waluta === 'EUR' || !ofi || !(dz.OFI > 0)) return { lista: [{ podmiot: '', kwota: doZaplaty, platnosc }], brakKontaOfi: s.waluta !== 'EUR' && !ofi && dz.OFI > 0 };
  return { lista: [
    { podmiot: 'INCO', kwota: dz.INCO, platnosc },
    { podmiot: 'OFI', kwota: dz.OFI, platnosc: { odbiorca: ofi.odbiorca, konto: ofi.konto, adres: ofi.adres }, konto: ofi },
  ].filter(x => x.kwota > 0.004) };
}
const koncowkaKonta = k => String(k || '').replace(/\D/g, '').slice(-4);

async function pokazQrPlatnosci() {
  const kw = kwotyPlatnosci();
  const doZaplaty = zaokr(suma() - zaplaconoNaMiejscu(kw));
  if (!(doZaplaty > 0)) { toast('Nie ma nic do zapłaty.', '', 3000); return; }
  const numer = s.tryb === 'edycja' ? s.edytowane : nastepnyNumer();
  const { platnosc } = ustawienia();
  let qr;
  try { qr = await zaladujQr(); } catch (err) { toast(err.message, 'blad', 5000); return; }
  if (!(kursEur() > 0) || kursZapisany()?.pobrano !== dataLok()) await pobierzKurs();
  const zamEur = s.waluta === 'EUR';
  const { lista: przelewy, brakKontaOfi } = przelewyDoZaplaty(doZaplaty);
  const dwa = przelewy.length > 1 || przelewy[0].podmiot === 'OFI';     // osobne konto dla OFI
  const doINCO = zaokr(przelewy.filter(x => x.podmiot !== 'OFI').reduce((a, x) => a + x.kwota, 0));
  // kwota w euro: w zamówieniu w euro – kwota z zamówienia (bez części zapłaconej na miejscu); w złotówkach – po kursie NBP
  const doZaplatyEur = zamEur && isFinite(sumaEur()) ? Math.max(0, Math.round(sumaEur() * (doZaplaty / suma()) * 100) / 100)
    : kursEur() > 0 ? Math.ceil(doZaplaty / kursEur()) : NaN;
  const kody = przelewy.map(x => ({ ...x, kod: zamEur ? '' : kodPrzelewu(x.kwota, numer, x.platnosc),
    strona: linkPlatnosci({ id: numer }, zamEur ? doZaplatyEur : x.kwota, zamEur, zamEur, true, x.konto) }));
  const przelew = kody.every(x => x.kod);
  const sepa = !dwa && isFinite(doZaplatyEur) ? kodSepa(doZaplatyEur, numer) : '';
  const revolut = doINCO > 0 ? linkRevolut(platnosc.revolut) : '';
  const kwotaRevolut = dwa ? doINCO : doZaplaty;
  // zakładka na start: Revolut, gdy klient płaci Revolutem; zamówienie w euro – SEPA; inaczej przelew w polskiej aplikacji banku
  const start = revolut && kw.some(p => p.forma === 'Revolut' && !p.zaplacone) ? 'revolut' : zamEur && sepa ? 'sepa' : przelew ? 'bank' : 'strona';
  const strona = kody[0].strona;
  const euroTxt = v => v.toFixed(2).replace('.', ',') + ' €';
  const opisPrzelewu = (x, i) => dwa ? `<p class="qr-czesc"><b>${kody.length > 1 ? `Przelew ${i + 1} z ${kody.length}: ` : ''}${esc(kwotaTxt(x.kwota))}</b>
    <small>${x.podmiot === 'OFI' ? 'produkty OFI → konto firmowe' : 'produkty INCO'} · ${esc(x.platnosc.odbiorca || '')} …${esc(koncowkaKonta(x.platnosc.konto))}</small></p>` : '';
  const html = `<div class="qr-platnosc">
    <p class="qr-kwota">${esc(zamEur ? euroTxt(doZaplatyEur) : kwotaTxt(doZaplaty))}<small>zamówienie ${esc(numer)}${krotkiNumer(numer) !== numer ? ` · w tytule wystarczy <b>${esc(krotkiNumer(numer))}</b>` : ''}${!zamEur && !dwa && isFinite(doZaplatyEur) ? ` · ≈ ${esc(euroTxt(doZaplatyEur))}` : ''}</small></p>
    ${kody.length > 1 ? `<p class="pasek-info">Produkty INCO i OFI – klient robi <b>dwa przelewy</b>: ${kody.map(x => `${esc(kwotaTxt(x.kwota))} (${x.podmiot})`).join(' + ')}. Najpierw pierwszy kod, potem drugi.</p>` : ''}
    ${brakKontaOfi ? '<p class="pasek-info blad">W zamówieniu są produkty OFI, ale nie ma konta firmowego – całość idzie na konto z Ustawień. Wpisz konto w Sklep → „Konto firmowe (produkty OFI)”.</p>' : ''}
    <div class="chipy male qr-zakladki">
      ${przelew ? `<button type="button" class="chip" data-qr="bank" aria-pressed="${start === 'bank'}">Polski bank</button>` : ''}
      ${sepa ? `<button type="button" class="chip" data-qr="sepa" aria-pressed="${start === 'sepa'}">Bank zagraniczny (SEPA €)</button>` : ''}
      <button type="button" class="chip" data-qr="strona" aria-pressed="${start === 'strona'}">${zamEur ? 'Dane do przelewu' : dwa ? 'Dane do przelewów' : 'BLIK i dane do przelewu'}</button>
      ${revolut ? `<button type="button" class="chip" data-qr="revolut" aria-pressed="${start === 'revolut'}">Revolut</button>` : ''}
    </div>
    ${sepa ? `<div class="qr-kod" data-qr-kod="sepa" ${start === 'sepa' ? '' : 'hidden'}>${svgQr(qr, sepa)}
      <p>Dla klienta z zagranicy: skanuje kod <b>w aplikacji swojego banku</b> („Scan & pay”, „GiroCode”, „Photo transfer”) – przelew SEPA w euro wypełni się sam: <b>${esc(euroTxt(doZaplatyEur))}</b> na Twoje konto EUR, w tytule numer zamówienia.
      Działa w wielu bankach strefy euro (np. w Niemczech, Austrii, Holandii, Belgii), ale nie we wszystkich – gdy bank nie czyta kodu, użyj zakładki Revolut albo „Dane do przelewu”.${zamEur ? '' : ` Kwota po kursie NBP ${esc(String(kursEur()).replace('.', ','))} zł, zaokrąglona w górę.`}</p></div>` : ''}
    ${przelew ? `<div class="qr-kod" data-qr-kod="bank" ${start === 'bank' ? '' : 'hidden'}>${kody.map((x, i) => opisPrzelewu(x, i) + svgQr(qr, x.kod)).join('')}
      <p>Klient skanuje kod <b>w aplikacji swojego banku</b> (opcja „Skanuj”, „Płatność QR” albo „Zdjęcie faktury”) – przelew wypełni się sam: odbiorca, konto, kwota i tytuł.</p></div>` : ''}
    <div class="qr-kod" data-qr-kod="strona" ${start === 'strona' ? '' : 'hidden'}>${kody.map((x, i) => opisPrzelewu(x, i) + svgQr(qr, x.strona, 'L')).join('')}
      <p>Klient skanuje kod <b>aparatem telefonu</b> – otworzy się strona ${zamEur ? 'po angielsku z IBAN-em, BIC-iem' : dwa ? 'z numerem konta' : `z numerem do BLIK-a${platnosc.blik ? ` (${esc(platnosc.blik)})` : ''}, numerem konta`}, kwotą i tytułem do skopiowania jednym dotknięciem.${dwa && doINCO > 0 && platnosc.blik ? ` Część INCO można zapłacić też BLIK-iem na telefon ${esc(platnosc.blik)}.` : ''}</p></div>
    ${revolut ? `<div class="qr-kod" data-qr-kod="revolut" ${start === 'revolut' ? '' : 'hidden'}>${svgQr(qr, revolut, 'L')}
      <p class="qr-link">kod prowadzi do: <a href="${esc(revolut)}" target="_blank" rel="noopener">${esc(revolut.replace('https://', ''))}</a></p>
      <p class="qr-opis-revolut">W opisie płatności wpisz:<b>${esc(krotkiNumer(numer))}</b>${krotkiNumer(numer) !== numer ? `<small>(pełny numer ${esc(numer)})</small>` : ''}</p>
      <p>Klient skanuje kod <b>zwykłym aparatem telefonu</b> (nie skanerem w aplikacji Revolut – ten czyta tylko kody Revoluta) i dotyka linku – otworzy się płatność do Ciebie w Revolucie. Kwotę <b>${esc(zamEur ? euroTxt(doZaplatyEur) : kwotaTxt(kwotaRevolut))}</b>${dwa ? ' (tylko część INCO – część OFI przelewem na konto firmowe)' : ''} i numer zamówienia (powyżej) wpisuje sam – Revolut nie pozwala podać ich w kodzie.</p>
      <details class="qr-revolut-strona"><summary>Klient woli skopiować numer? Pokaż kod do strony z numerem</summary>${svgQr(qr, strona + '&m=r', 'L')}
        <p>Ten kod skanuje się <b>aparatem telefonu</b> (nie w Revolucie) – otworzy stronę z numerem do skopiowania i przyciskiem „Otwórz Revolut”.</p></details></div>` : ''}
  </div>`;
  const zakladki = e => {
    const b = e.target.closest('[data-qr]');
    if (!b) return;
    $$('[data-qr]').forEach(c => c.setAttribute('aria-pressed', String(c === b)));
    $$('[data-qr-kod]').forEach(k => { k.hidden = k.dataset.qrKod !== b.dataset.qr; });
  };
  document.addEventListener('click', zakladki);
  try { await okno('Zapłata kodem QR', html, [{ etykieta: 'Zamknij', wartosc: true, autofocus: true }]); }
  finally { document.removeEventListener('click', zakladki); }
}

const SZKIC = 'or-stoisko-szkic-2';
const ZAPLACONE_ZAWSZE = new Set(['Gotówka', 'Karta']);

const transportDomyslny = () => {
  const t = ustawienieTekst('transport_domyslny');
  return t !== '' && isFinite(liczba(t)) ? liczbaNaTekst(liczba(t)) : liczbaNaTekst(TRANSPORT_DOMYSLNY);
};
const pusty = () => ({
  tryb: 'nowe', edytowane: '', data: '', typ: 'miejsce', przewoznik: 'InPost', punkt: '', kurierCsv: '', koszyk: [], klientId: '', telefon: '', nazwa: '', email: '', uwagi: '',
  szukaj: '', grupa: '', paczkomat: '', adres: '', nrPrzesylki: '', kodNadania: '', transportTxt: '', realizuje: '', magazyn: '',
  waluta: 'PLN', eurTxt: '', eurKorekta: 0, kursZam: '', jezyk: '', oplacaOdbiorca: false, pobranieTxt: '',
  platnosci: [{ k: uuid(), forma: 'Przelew', kwotaTxt: '', zaplacone: false }],
});

let s = wczytajSzkic();
let zapisuje = false;
let ocrTrwa = false;

function wczytajSzkic() {
  try {
    const z = JSON.parse(localStorage.getItem(SZKIC));
    if (z && Array.isArray(z.koszyk)) return { ...pusty(), ...z, tryb: 'nowe', edytowane: '' };
  } catch { /* pusto */ }
  return pusty();
}
const zachowaj = () => { if (s.tryb === 'nowe') { try { localStorage.setItem(SZKIC, JSON.stringify(s)); } catch { /* bez znaczenia */ } } };

// ───────────────────────── ceny i sumy ─────────────────────────

const biezacyKlient = () => klientId(s.klientId);
const cenaBazowa = p => (p.symbol && p.cena_cennik !== '' ? cenaKlienta(biezacyKlient(), p.symbol, num(p.cena_cennik)) : NaN);

/** Cena sztuki: puste pole = cena klienta (albo z cennika); „10%” = rabat procentowy od ceny z cennika. */
function cena(p) {
  const t = String(p.cenaTxt ?? '').trim();
  const cennik = p.cena_cennik === '' ? NaN : num(p.cena_cennik);
  if (!t) return cenaBazowa(p);
  const proc = /^-?\s*(\d+(?:[.,]\d+)?)\s*%$/.exec(t);
  if (proc) return isFinite(cennik) ? zaokr(cennik * (1 - liczba(proc[1]) / 100)) : NaN;
  return zaokr(liczba(t));
}
const ilosc = p => liczba(p.iloscTxt ?? '1');
const wartosc = p => zaokr(cena(p) * ilosc(p));
const sumaProduktow = () => zaokr(s.koszyk.reduce((a, p) => a + (isFinite(wartosc(p)) ? wartosc(p) : 0), 0));
/** Poczta Polska „przesyłkę opłaca odbiorca” – klient płaci za przesyłkę przy odbiorze, więc transportu nie ma na paragonie. */
const odbiorcaPlaci = () => s.typ === 'wysylka' && s.przewoznik === 'Poczta Polska' && Boolean(s.oplacaOdbiorca);
function kosztTransportu() {
  if (s.typ !== 'wysylka' || odbiorcaPlaci()) return 0;
  const t = String(s.transportTxt ?? '').trim();
  const v = liczba(t === '' ? transportDomyslny() : t);
  return isFinite(v) ? zaokr(v) : NaN;
}
const suma = () => zaokr(sumaProduktow() + (isFinite(kosztTransportu()) ? kosztTransportu() : 0));
/** Podmiot pozycji koszyka: z katalogu – wg cennika (tylko OFI → OFI, inaczej INCO); spoza cennika – zawsze INCO (kartoteki zbiorcze są tylko w INCO). */
const podmiotKoszyka = p => (p.symbol ? podmiotPozycji({ symbol: p.symbol }) : 'INCO');
/** Kwoty INCO i OFI w koszyku (transport do INCO, a przy samych produktach OFI – do OFI). */
const kwotyKoszyka = () => kwotyPodmiotow([
  ...s.koszyk.map(p => ({ symbol: p.symbol || 'X', podmiot: podmiotKoszyka(p), wartosc: isFinite(wartosc(p)) ? wartosc(p) : 0 })),
  { symbol: SYMBOL_TRANSPORTU, wartosc: isFinite(kosztTransportu()) ? kosztTransportu() : 0 }]);

// ───────────────────────── euro i język wiadomości ─────────────────────────
// Zamówienie w EUR: ceny z katalogu (zł) przeliczone po kursie NBP i zaokrąglone do pełnych euro; kwotę można poprawić.
// W arkuszu zostają kwoty w złotych (paragon, rozliczenia), a obok: waluta, kurs, suma_eur.
const KLUCZ_KURSU = 'or-stoisko-kurs-eur';
const kursZapisany = () => { try { return JSON.parse(localStorage.getItem(KLUCZ_KURSU)) || null; } catch { return null; } };
let kursPobierany = false;
async function pobierzKurs() {
  if (kursPobierany || !navigator.onLine) return;
  kursPobierany = true;
  try {
    const jutro = dataLok(new Date(Date.now() + 86400000));   // tabela z dziś (NBP publikuje w dni robocze ok. 12:00)
    const w = await wywolaj('kursNBP', { waluta: 'EUR', data: jutro }, 30000);
    if (w && w.kurs > 0) {
      localStorage.setItem(KLUCZ_KURSU, JSON.stringify({ kurs: w.kurs, data: w.data_tabeli, tabela: w.tabela, pobrano: dataLok() }));
      if ($('#platnosci')) odswiezPlatnosci();
    }
  } catch { /* zostaje ostatni zapisany kurs */ } finally { kursPobierany = false; }
}
const kursEur = () => num(kursZapisany()?.kurs);
// przy edycji zamówienia w euro: kurs z zamówienia, a ręczna poprawka euro (np. zaokrąglenie w dół) zostaje jako korekta
const kursObliczen = () => (num(s.kursZam) > 0 ? num(s.kursZam) : kursEur());
const sumaEurWyliczona = () => (kursObliczen() > 0 ? Math.round(suma() / kursObliczen()) + (num(s.eurKorekta) || 0) : NaN);
function sumaEur() {
  const t = String(s.eurTxt || '').trim();
  return t ? zaokr(liczba(t)) : sumaEurWyliczona();
}
const jezykWiadomosci = () => s.jezyk || (s.waluta === 'EUR' || s.przewoznik === MIEDZYNARODOWY || (telefonE164(s.telefon) && !telefonE164(s.telefon).startsWith('+48')) ? 'en' : 'pl');
function htmlWaluty() {
  const k = kursZapisany();
  const eur = s.waluta === 'EUR';
  return `<div class="chipy male waluta">
      <button type="button" class="chip" data-akcja="waluta" data-v="PLN" aria-pressed="${!eur}">PLN</button>
      <button type="button" class="chip" data-akcja="waluta" data-v="EUR" aria-pressed="${eur}">EUR (€)</button>
    </div>
    ${eur ? `<div class="eur-panel">
      <p class="podpowiedz">${num(s.kursZam) > 0 ? `Kurs z zamówienia ${esc(String(s.kursZam).replace('.', ','))} zł – suma w euro przelicza się po zmianie produktów i transportu.` : k ? `Kurs NBP ${esc(String(k.kurs).replace('.', ','))} zł (tabela ${esc(k.tabela || '')} z ${esc(k.data || '')}).` : 'Pobieram kurs NBP…'}
        ${ustawienia().platnosc.kontoEur || kwotyPlatnosci().every(p => p.forma === 'Gotówka') ? '' : '<b class="blad">Uzupełnij konto EUR (IBAN) w Ustawieniach.</b>'}</p>
      <p class="podpowiedz">${kwotyPlatnosci().some(p => p.forma === 'Gotówka') ? 'Gotówka w euro – w kasie zapisze się kwota w euro.' : 'Przelew na konto w euro (IBAN z Ustawień).'}</p>
      <label class="cena eur-kwota"><span>${kwotyPlatnosci().every(p => p.forma === 'Gotówka') ? 'Klient płaci gotówką w euro (zaokrąglone; możesz poprawić)' : 'Do zapłaty w euro (zaokrąglone; możesz poprawić)'}</span>
        <input data-pole="eur" inputmode="decimal" autocomplete="off" value="${esc(s.eurTxt)}" placeholder="${esc(isFinite(sumaEurWyliczona()) ? String(sumaEurWyliczona()) : '')}"></label>
      <p class="podpowiedz">${esc(kwotaTxt(suma()))} ≈ <b id="suma-eur">${isFinite(sumaEur()) ? esc(String(sumaEur()).replace('.', ',')) + ' €' : '—'}</b></p>
    </div>` : ''}`;
}
function htmlJezyka() {
  const j = jezykWiadomosci();
  return `<span class="etykieta">Wiadomość do klienta</span>
    <div class="chipy male jezyk">${[['pl', 'po polsku'], ['en', 'po angielsku']].map(([w, e]) => `<button type="button" class="chip" data-akcja="jezyk" data-v="${w}" aria-pressed="${j === w}">${e}</button>`).join('')}</div>`;
}

function opisRabatu(p) {
  const c = cena(p);
  if (p.cena_cennik === '' || !isFinite(c)) return '';
  const r = zaokr(num(p.cena_cennik) - c);
  if (Math.abs(r) < 0.005) return '';
  if (r < 0) return `cena wyższa od cennika o ${kwotaTxt(-r)}`;
  return `rabat ${kwotaTxt(r * ilosc(p) || r)} (${Math.round((r / num(p.cena_cennik)) * 100)}%)`;
}

/** Kwoty płatności: wiersz z pustą kwotą dostaje resztę (tylko jeden może być pusty – ostatni). */
function kwotyPlatnosci() {
  const razem = suma();
  const wpisane = s.platnosci.map(p => (String(p.kwotaTxt || '').trim() === '' ? null : zaokr(liczba(p.kwotaTxt))));
  const iPusty = wpisane.lastIndexOf(null);
  const reszta = zaokr(razem - wpisane.reduce((a, v, i) => a + (i === iPusty || v === null ? 0 : v), 0));
  return s.platnosci.map((p, i) => ({ ...p, kwota: i === iPusty ? reszta : (wpisane[i] ?? 0), auto: i === iPusty }));
}
const zaplaconoNaMiejscu = kw => zaokr(kw.reduce((a, p) => a + (ZAPLACONE_ZAWSZE.has(p.forma) || p.zaplacone ? p.kwota : 0), 0));

// ───────────────────────── widok: produkty ─────────────────────────

function htmlWynikow() {
  if (!dane.produkty.length) return `<p class="pusto">Katalog jest pusty. Połącz się z internetem, żeby go pobrać, albo dodaj pozycję spoza cennika.</p>`;
  if (!s.szukaj.trim() && !s.grupa) return `<p class="podpowiedz-szukaj">Wpisz kilka liter nazwy lub symbolu – np. <b>wash 6</b>, <b>nukini</b>, <b>kuripe</b> – albo wybierz kategorię.</p>`;
  const lista = szukajProduktow(s.szukaj, s.grupa, 50);
  if (!lista.length) return `<p class="pusto">Nic nie pasuje do „${esc(s.szukaj)}”. Możesz dodać pozycję spoza cennika.</p>`;
  const wKoszyku = new Map();
  s.koszyk.forEach(p => { if (p.symbol) wKoszyku.set(p.symbol, (wKoszyku.get(p.symbol) || 0) + (ilosc(p) || 0)); });
  const k = biezacyKlient();
  const przycisk = w => {
    const c = cenaKlienta(k, w.symbol, w.cena);
    const ile = wKoszyku.get(w.symbol);
    const brak = w.stan !== null && w.stan <= 0;
    return `<button type="button" class="wariant${ile ? ' wybrany' : ''}${brak ? ' brak' : ''}" data-akcja="dodaj" data-symbol="${esc(w.symbol)}">
      <span class="w-nazwa">${esc(w.wariant || 'Dodaj')}${w.stan !== null ? ` · ${brak ? 'brak' : esc(iloscTxt(w.stan)) + ' szt.'}` : ''}</span>
      <b>${c !== w.cena ? `<s>${esc(kwotaTxt(w.cena))}</s> ` : ''}${esc(kwotaTxt(c))}</b>
      ${ile ? `<span class="w-ile">×${esc(iloscTxt(ile))}</span>` : ''}</button>`;
  };
  return `<ul class="produkty kompakt">${lista.map(p => `<li class="produkt">
      <div class="p-gora">
        <span class="p-nazwa">${esc(p.produkt)} <small>${esc(p.kategoria)}${p.warianty.length === 1 ? ' · ' + esc(p.warianty[0].symbol) : ''}</small></span>
      </div>
      <div class="warianty">${p.warianty.map(przycisk).join('')}</div>
    </li>`).join('')}</ul>`;
}

function htmlPozycji(p) {
  const c = cena(p);
  const w = wartosc(p);
  return `<li data-k="${esc(p.k)}">
    <div class="poz-gora">
      ${p.symbol
        ? `<span class="poz-nazwa">${esc(p.nazwa)}<small>${esc(p.symbol)}${podmiotKoszyka(p) === 'OFI' ? ' · <b class="znak-ofi">OFI</b>' : ''} · cennik ${esc(kwotaTxt(num(p.cena_cennik)))}${cenaBazowa(p) !== num(p.cena_cennik) ? ' · dla klienta ' + esc(kwotaTxt(cenaBazowa(p))) : ''}</small></span>`
        : `<label class="poz-nazwa"><span class="sr">Nazwa</span><input data-pole="nazwa" value="${esc(p.nazwa)}" placeholder="Nazwa produktu" autocomplete="off"></label>`}
      <button type="button" class="usun" data-akcja="usun" aria-label="Usuń ${esc(p.nazwa || 'pozycję')}">×</button>
    </div>
    <div class="poz-dol">
      <div class="stepper">
        <button type="button" data-akcja="minus" aria-label="Mniej">−</button>
        <input data-pole="ilosc" inputmode="decimal" aria-label="Ilość" value="${esc(p.iloscTxt ?? '1')}">
        <button type="button" data-akcja="plus" aria-label="Więcej">+</button>
      </div>
      <label class="cena"><span>${p.symbol ? 'Cena szt. (po rabacie)' : 'Cena szt.'}</span>
        <input data-pole="cena" inputmode="decimal" autocomplete="off" value="${esc(p.cenaTxt ?? '')}"
          placeholder="${p.symbol ? esc(liczbaNaTekst(cenaBazowa(p))) : '0,00'}"></label>
      <b class="poz-wartosc">${isFinite(w) ? esc(kwotaTxt(w)) : '—'}</b>
    </div>
    ${p.symbol ? '' : `<div class="poz-spoza">
      <label><span>Grupa w Subiekcie</span><select data-pole="spoza"${p.spoza ? '' : ' class="brak"'}>${p.spoza ? '' : '<option value="">– wybierz –</option>'}${GRUPY_SPOZA.map(g =>
        `<option value="${g.k}"${g.k === p.spoza ? ' selected' : ''}>${esc(g.k + ' ' + g.nazwa)}</option>`).join('')}</select></label>
      <label><span>Uwaga</span><input data-pole="uwaga" value="${esc(p.uwaga || '')}" placeholder="np. kolor, rozmiar, od kogo" autocomplete="off"></label></div>`}
    <small class="poz-rabat${!isFinite(c) && p.cenaTxt ? ' blad' : ''}">${!isFinite(c) && p.cenaTxt ? 'Nieprawidłowa cena' : esc(opisRabatu(p))}</small>
  </li>`;
}

const htmlKoszyka = () => (s.koszyk.length
  ? `<ul class="pozycje">${s.koszyk.map(htmlPozycji).join('')}</ul>`
  : '<p class="pusto">Dotknij produktu, żeby dodać go do zamówienia.</p>');

// ───────────────────────── widok: klient, wysyłka, płatność ─────────────────────────

function opisKlienta() {
  const k = biezacyKlient();
  if (k) {
    const ceny = opisCenKlienta(k);
    return `Stały klient: ${k.nazwa || 'bez nazwy'}${k.email ? ' · ' + k.email : ''}${ceny ? ' · ' + ceny : ''}`;
  }
  if (!s.telefon) return 'Telefon jest potrzebny do wysłania SMS-a lub WhatsAppa.';
  if (!telefonE164(s.telefon)) return 'Sprawdź numer – 9 cyfr albo z kierunkowym, np. +44…';
  return 'Nowy klient – zapisze się na liście klientów.';
}

function htmlWysylki() {
  if (s.typ !== 'wysylka') return '';
  const t = kosztTransportu();
  const pp = !czyInPost(s.przewoznik);
  const wybranyChip = czyInPost(s.przewoznik) || s.przewoznik === 'Poczta Polska' ? s.przewoznik : 'Inny';
  const chipyPrzewoznika = `<div class="chipy male przewoznik">${PRZEWOZNICY.map(([w, e]) => `<button type="button" class="chip" data-akcja="przewoznik" data-v="${esc(w)}" aria-pressed="${wybranyChip === w}">${esc(e)}</button>`).join('')}</div>`;
  if (pp) {
    return `<article class="panel wysylka-panel">
    <header><h2>Wysyłka – ${esc(s.przewoznik)}</h2></header>
    ${chipyPrzewoznika}
    ${s.przewoznik === 'Poczta Polska' ? `<label class="przycisk szeroki zrzuty${ocrTrwa ? ' trwa' : ''}">
      <input type="file" accept="image/*" multiple data-pole="zrzuty" hidden>
      <span id="ocr-opis">${ocrTrwa ? 'Odczytuję…' : 'Wczytaj zrzut z e-nadawcy (Poczta Polska)'}</span>
    </label>` : ''}
    <button type="button" class="przycisk szeroki drugorzedny" data-akcja="bl-paczka">📦 Wpisz dane przesyłki przez BL Paczkę (uzupełni adres i pobierze CSV)</button>
    <p class="podpowiedz">${s.przewoznik === 'Poczta Polska' ? 'Nadaj przesyłkę w e-nadawcy, zrób zrzut ekranu formularza przesyłki (adresat + numer nadania) i wczytaj go – odbiorca, adres, telefon, e-mail i numer nadania wpiszą się same. Sprawdź je przed zapisem.' : 'Wpisz adres i numer przesyłki od przewoźnika.'}
      <button type="button" class="link" data-akcja="wyczysc-wysylke">Wyczyść dane wysyłki i klienta</button></p>
    <label class="pole"><span class="etykieta">Adres dostawy (z krajem)</span>
      <textarea data-pole="adres" rows="3" autocomplete="off" placeholder="ulica i numer, kod, miejscowość, kraj">${esc(s.adres)}</textarea></label>
    <div class="dwa-pola">
      <label class="pole"><span class="etykieta">Przewoźnik</span>
        <select data-pole="przewoznikInny">${PRZEWOZNICY_INNI.map(([w, e]) => `<option value="${esc(w)}"${s.przewoznik === w ? ' selected' : ''}>${esc(e)}</option>`).join('')}</select></label>
      <label class="pole"><span class="etykieta">Punkt odbioru (kod, jeśli do punktu)</span>
        <input data-pole="punkt" autocomplete="off" autocapitalize="characters" value="${esc(s.punkt)}" placeholder="np. PL12345, DE0123"></label>
    </div>
    <label class="pole"><span class="etykieta">Numer nadania / przesyłki</span>
      <input data-pole="nrPrzesylki" autocomplete="off" autocapitalize="characters" value="${esc(s.nrPrzesylki)}" placeholder="np. RR123456789PL, PX1234567890"></label>
    ${s.przewoznik === 'Poczta Polska' ? `<label class="przelacznik"><input type="checkbox" data-pole="oplacaOdbiorca" ${s.oplacaOdbiorca ? 'checked' : ''}> Przesyłkę opłaca odbiorca (płaci przy odbiorze – bez transportu na paragonie)</label>` : ''}
    ${odbiorcaPlaci() ? '' : `<label class="pole"><span class="etykieta">Transport (pozycja na paragonie)</span>
      <input data-pole="transport" inputmode="decimal" autocomplete="off" value="${esc(s.transportTxt)}" placeholder="${esc(transportDomyslny())}">
      ${!isFinite(t) ? '<span class="podpowiedz blad">Sprawdź kwotę transportu.</span>' : ''}</label>`}
    ${s.platnosci.some(p => p.forma === POBRANIE) ? `<label class="pole"><span class="etykieta">Kwota pobrania wpisana w e-nadawcy (do sprawdzenia)</span>
      <input data-pole="pobranie" inputmode="decimal" autocomplete="off" value="${esc(s.pobranieTxt)}" placeholder="np. 1560,00"></label>` : ''}
    <span class="etykieta">Kto wysyła</span>
    <div class="chipy">${OSOBY_WYSYLKI.map(o => `<button type="button" class="chip" data-akcja="realizuje" data-osoba="${esc(o)}" aria-pressed="${s.realizuje === o}">${esc(o)}</button>`).join('')}</div>
  </article>`;
  }
  return `<article class="panel wysylka-panel">
    <header><h2>Wysyłka ${esc(s.przewoznik || 'InPost')}</h2></header>
    ${chipyPrzewoznika}
    <label class="przycisk szeroki zrzuty${ocrTrwa ? ' trwa' : ''}">
      <input type="file" accept="image/*" multiple data-pole="zrzuty" hidden>
      <span id="ocr-opis">${ocrTrwa ? 'Odczytuję…' : 'Wczytaj 2 zrzuty z InPost: odbiorca + etykieta'}</span>
    </label>
    <p class="podpowiedz">Zaznacz oba zrzuty naraz: 1) ekran z zapisanym odbiorcą (imię, nazwisko, telefon, e-mail, paczkomat), 2) etykietę – „Szczegóły przesyłki” (nr przesyłki, kod nadania). Dane wpiszą się w pola poniżej i w dane klienta – sprawdź je przed zapisem.
      <button type="button" class="link" data-akcja="wyczysc-wysylke">Wyczyść dane wysyłki i klienta</button></p>
    <label class="pole"><span class="etykieta">${s.przewoznik === MIEDZYNARODOWY ? 'Paczkomat / punkt za granicą' : 'Paczkomat'}</span>
      <input data-pole="paczkomat" autocomplete="off" autocapitalize="characters" value="${esc(s.paczkomat)}" placeholder="${s.przewoznik === MIEDZYNARODOWY ? 'np. FR004437' : 'np. WAWR01BAPP (puste = kurier)'}"></label>
    <label class="pole"><span class="etykieta">Adres ${s.paczkomat ? 'paczkomatu' : 'dostawy'}</span>
      <input data-pole="adres" autocomplete="off" value="${esc(s.adres)}" placeholder="ulica, kod, miejscowość"></label>
    <div class="dwa-pola">
      <label class="pole"><span class="etykieta">Numer przesyłki</span><input data-pole="nrPrzesylki" inputmode="numeric" autocomplete="off" value="${esc(s.nrPrzesylki)}"></label>
      <label class="pole"><span class="etykieta">Kod nadania</span><input data-pole="kodNadania" inputmode="numeric" autocomplete="off" value="${esc(s.kodNadania)}"></label>
    </div>
    <label class="pole"><span class="etykieta">Transport (pozycja na paragonie)</span>
      <input data-pole="transport" inputmode="decimal" autocomplete="off" value="${esc(s.transportTxt)}" placeholder="${esc(transportDomyslny())}">
      ${!isFinite(t) ? '<span class="podpowiedz blad">Sprawdź kwotę transportu.</span>' : ''}</label>
    <span class="etykieta">Kto wysyła</span>
    <div class="chipy">${OSOBY_WYSYLKI.map(o => `<button type="button" class="chip" data-akcja="realizuje" data-osoba="${esc(o)}" aria-pressed="${s.realizuje === o}">${esc(o)}</button>`).join('')}</div>
  </article>`;
}

function htmlPlatnosci() {
  const kw = kwotyPlatnosci();
  const zapl = zaplaconoNaMiejscu(kw);
  const razem = suma();
  return `${kw.map((p, i) => `<div class="platnosc" data-k="${esc(p.k)}">
      <div class="chipy male">${FORMY.filter(([w]) => w !== POBRANIE || s.typ === 'wysylka' || p.forma === POBRANIE).map(([w, e]) => `<button type="button" class="chip" data-akcja="forma" data-forma="${esc(w)}" aria-pressed="${p.forma === w}">${esc(e)}</button>`).join('')}</div>
      <div class="platnosc-dol">
        <label class="cena"><span>Kwota${p.auto ? ' (reszta)' : ''}</span>
          <input data-pole="kwota" inputmode="decimal" autocomplete="off" value="${esc(p.kwotaTxt)}" placeholder="${esc(liczbaNaTekst(p.kwota))}"></label>
        ${p.forma === POBRANIE ? '<span class="podpowiedz">klient płaci przy odbiorze</span>' : ZAPLACONE_ZAWSZE.has(p.forma) ? '<span class="znacznik-ok">zapłacone</span>'
          : `<label class="przelacznik"><input type="checkbox" data-pole="zaplacone" ${p.zaplacone ? 'checked' : ''}> zapłacone na miejscu (pokazał potwierdzenie)</label>`}
        ${kw.length > 1 ? `<button type="button" class="usun" data-akcja="usun-platnosc" aria-label="Usuń płatność">×</button>` : ''}
      </div>
    </div>`).join('')}
    <button type="button" class="link" data-akcja="podziel">+ Podziel płatność</button>
    <p class="podpowiedz" id="opis-platnosci">${razem - zapl > 0.005
      ? `Zapłacone teraz: ${kwotaTxt(zapl)} · do zapłaty: <b>${kwotaTxt(zaokr(razem - zapl))}</b> – ${(() => { const { lista, brakKontaOfi } = przelewyDoZaplaty(zaokr(razem - zapl));
          return lista.length > 1 ? `dwa przelewy: ${lista.map(x => `${kwotaTxt(x.kwota)} ${x.podmiot === 'OFI' ? 'OFI na konto firmowe' : 'INCO'}`).join(' + ')}.`
            : lista[0].podmiot === 'OFI' ? 'produkty OFI – przelew na konto firmowe.'
            : brakKontaOfi ? 'w wiadomości będą dane do przelewu i BLIK. <b class="blad">Produkty OFI: brak konta firmowego (Sklep → Konto firmowe).</b>' : 'w wiadomości będą dane do przelewu i BLIK.'; })()}`
      : 'Całość zapłacona – wiadomość będzie potwierdzeniem zakupu.'}</p>
    ${razem - zapl > 0.005 && kw.some(p => p.forma !== POBRANIE) ? `<button type="button" class="drugorzedny szeroki qr-przycisk" data-akcja="qr-platnosc">📱 Pokaż klientowi kod QR do zapłaty (${s.waluta === 'EUR' ? 'przelew €, Revolut' : 'BLIK, przelew, Revolut'})</button>` : ''}`;
}

/** Magazyn zamówienia: wybrany ręcznie → przy wysyłce wg osoby wysyłającej (Grażynka = GR, Olek = INC) → Elsterska (INC). */
/** „Inny przewoźnik”: okno BL Paczki dla niezapisanego zamówienia → adres, punkt, przewoźnik i klient wracają do formularza (+ plik CSV). */
async function blPaczka() {
  const pobranie = s.platnosci.filter(p => p.forma === POBRANIE).reduce((a, p) => a + (isFinite(liczba(p.kwotaTxt)) && String(p.kwotaTxt).trim() ? liczba(p.kwotaTxt) : suma()), 0);
  const szkic = { _szkic: true, id: s.edytowane || '', klient_id: s.klientId, _klient: { nazwa: s.nazwa, telefon: s.telefon, email: s.email },
    adres_dostawy: s.adres, przewoznik: s.przewoznik, dostawa: s.przewoznik, punkt_odbioru: s.punkt, magazyn: magazynZamowienia(), kurier_csv: s.kurierCsv,
    platnosci: JSON.stringify(pobranie > 0 ? [{ forma: POBRANIE, kwota: pobranie }] : []),
    _pozycje: s.koszyk.map(p => ({ symbol: p.symbol, nazwa: p.nazwa, ilosc: p.iloscTxt })) };
  let f;
  try { f = await eksportKuriera(szkic); } catch (err) { toast('Nie udało się: ' + err.message, 'blad', 7000); return; }
  if (!f || typeof f !== 'object') return;
  s.kurierCsv = JSON.stringify(f);
  s.adres = adresTekstem(f);
  const przew = przewoznikZKuriera(f.kurier, f.kraj);
  s.przewoznik = przew;
  if (czyInPost(przew)) { s.paczkomat = f.doreczenie === 'punkt odbioru' ? f.punkt : ''; s.punkt = ''; }
  else s.punkt = f.doreczenie === 'punkt odbioru' ? f.punkt : '';
  if (przew === MIEDZYNARODOWY && s.waluta !== 'EUR') { s.waluta = 'EUR'; pobierzKurs(); }
  if (f.odbiorca && !s.nazwa) s.nazwa = f.odbiorca;
  if (f.telefon && !s.telefon) s.telefon = telefonE164(f.telefon) || f.telefon;
  if (f.email && !s.email) s.email = f.email;
  if (!s.klientId && s.telefon) { const k = klientPoTelefonie(s.telefon); if (k) ustawKlienta(k); }
  zachowaj();
  odswiezWysylke();
  [['nazwa-klienta', s.nazwa], ['telefon', s.telefon], ['email', s.email]].forEach(([pole, v]) => { const el = $(`[data-pole="${pole}"]`); if (el) el.value = v; });
  const oc = $('#opis-klienta'); if (oc) oc.textContent = opisKlienta();
  odswiezPlatnosci();
  toast('Adres, przewoźnik i punkt wpisane do zamówienia – sprawdź i zapisz zamówienie.', 'ok', 6000);
}

function magazynZamowienia() {
  if (s.magazyn && !(s.typ === 'wysylka' && s.magazyn === 'ONE')) return s.magazyn;
  if (s.typ === 'wysylka' && s.realizuje) return s.realizuje === 'Grażynka' ? 'GR' : 'INC';
  return 'INC';
}
function htmlMagazynu() {
  const m = magazynZamowienia();
  return `<span class="etykieta-mag">Magazyn:</span>${MAGAZYNY.filter(([sym]) => s.typ !== 'wysylka' || sym !== 'ONE').map(([sym, e]) =>
    `<button type="button" class="chip" data-akcja="magazyn" data-mag="${sym}" aria-pressed="${m === sym}" title="${esc(e)}">${sym}${sym === 'GR' ? ' Grażynka' : sym === 'INC' ? ' Elsterska' : ''}</button>`).join('')}
    ${!s.magazyn && s.typ === 'wysylka' && s.realizuje ? `<small>wg „kto wysyła”</small>` : ''}`;
}
const odswiezMagazyn = () => { const el = $('#magazyn-zam'); if (el) el.innerHTML = htmlMagazynu(); };

export function render(arg) {
  if (!gotowe()) { location.replace('#ustawienia'); return; }
  if (s.waluta === 'EUR' && kursZapisany()?.pobrano !== dataLok()) pobierzKurs();
  if (location.hash.startsWith('#edytuj/')) {
    if (s.tryb !== 'edycja' || s.edytowane !== arg) {
      const wynik = zaladujDoEdycji(arg);
      if (!wynik) { $('#widok').innerHTML = '<section class="ekran"><h1>Nie ma takiego zamówienia</h1><p><a href="#lista">Wróć do listy</a></p></section>'; return; }
    }
  } else if (s.tryb === 'edycja') {
    s = wczytajSzkic();
  }
  // „Wysyłka” z ekranu „Nowe” (#paczka): formularz z etapami tylko do wysyłek
  const paczka = location.hash.startsWith('#paczka');
  if (paczka && s.tryb !== 'edycja' && s.typ !== 'wysylka') { s.typ = 'wysylka'; s.etap = 'przesylka'; zachowaj(); }
  const u = ustawienia();
  const edycja = s.tryb === 'edycja';
  const kontekst = s.typ === 'wysylka' ? '📦 Wysyłka · INCO · bez wydarzenia' : ['🛍️ Na miejscu', u.wydarzenie, 'INCO'].filter(Boolean).join(' · ');
  $('#widok').innerHTML = `
  <section class="ekran nowe">
    <header class="naglowek-zam">
      <div><span class="etykieta">${edycja ? 'Edycja zamówienia' : 'Nowe zamówienie'}</span><h1 class="numer">${esc(edycja ? s.edytowane : nastepnyNumer())}</h1>
        <label class="data-zam"><span>Data</span><input type="date" data-pole="data" value="${esc(s.data || dataLok())}" max="${esc(dataLok())}"></label></div>
      ${edycja ? `<span class="naglowek-akcje"><button type="button" class="zapisz-gora" data-akcja="zatwierdz" data-kanal="">Zapisz zmiany</button>
           <a class="kontekst" href="#zamowienie/${encodeURIComponent(s.edytowane)}">Porzuć zmiany</a></span>`
        : `<span class="naglowek-akcje"><a class="kontekst" href="#nowe" title="Zmień rodzaj sprzedaży i wydarzenie">${esc(kontekst)}</a>
           <button type="button" class="drugorzedny maly" data-akcja="wyczysc-wszystko">Wyczyść zamówienie</button></span>`}
    </header>
    <ol class="etapy-zam" aria-label="Etapy zamówienia">${htmlEtapow()}</ol>
    <div class="chipy typ-sprzedazy" data-etapy="przesylka produkty"${paczka ? ' hidden' : ''}>
      <button type="button" class="chip" data-akcja="typ" data-typ="miejsce" aria-pressed="${s.typ === 'miejsce'}">Na miejscu</button>
      <button type="button" class="chip" data-akcja="typ" data-typ="wysylka" aria-pressed="${s.typ === 'wysylka'}">Wysyłka</button>
    </div>
    <div class="chipy male magazyn-zam" id="magazyn-zam" data-etapy="przesylka produkty">${htmlMagazynu()}</div>
    <div class="uklad-zam">
      <div class="kolumna-produkty">
        <p class="podpowiedz etap-podp" data-etapy="przesylka">Nadaj paczkę w InPost (albo e-nadawcy) i wczytaj zrzuty – dane klienta i adres wpiszą się same. Za pobraniem? Dotknij „Dalej” – zrzut wczytasz w kroku „Klient”, gdy znasz kwotę.</p>
        <div id="wysylka" data-etapy="przesylka klient">${htmlWysylki()}</div>
        <div class="szukaj-wiersz" data-etapy="produkty">
          <label class="pole szukaj"><span class="sr">Szukaj produktu</span>
            <input type="search" data-pole="szukaj" value="${esc(s.szukaj)}" placeholder="Szukaj produktu: nazwa, symbol, gramatura" autocomplete="off" enterkeyhint="search"></label>
          <button type="button" class="wyczysc-szukaj" data-akcja="wyczysc-szukaj" aria-label="Wyczyść wyszukiwanie"${s.szukaj ? '' : ' hidden'}>×</button>
        </div>
        ${dane.grupy.length ? `<div class="chipy male grupy" data-etapy="produkty">${dane.grupy.map(g => `<button type="button" class="chip" data-akcja="grupa" data-grupa="${esc(g)}" aria-pressed="${s.grupa === g}">${esc(g)}</button>`).join('')}</div>` : ''}
        <div id="wyniki" data-etapy="produkty">${htmlWynikow()}</div>
        <button type="button" class="drugorzedny szeroki" data-akcja="spoza" data-etapy="produkty">+ Pozycja spoza cennika</button>
      </div>

      <div class="kolumna-koszyk">
        <article class="panel koszyk" id="panel-koszyka" data-etapy="koszyk platnosc">
          <header><h2>Zamówienie</h2>${s.koszyk.length ? '<button type="button" class="link" data-akcja="wyczysc">Wyczyść</button>' : ''}</header>
          <div id="koszyk">${htmlKoszyka()}</div>
          <div class="suma"><span>Razem<small id="suma-opis">${esc(opisSumy())}</small></span><b id="suma">${esc(kwotaTxt(suma()))}</b></div>
        </article>

        <article class="panel" data-etapy="klient">
          <h2>Klient</h2>
          <label class="pole"><span class="etykieta">Telefon</span>
            <input data-pole="telefon" type="tel" inputmode="tel" autocomplete="off" value="${esc(s.telefon)}" placeholder="np. 600 100 200">
            <span class="podpowiedz" id="opis-klienta">${esc(opisKlienta())}</span></label>
          <label class="pole"><span class="etykieta">Imię i nazwisko</span>
            <input data-pole="nazwa-klienta" autocomplete="off" value="${esc(s.nazwa)}" placeholder="Wpisz – podpowiem stałych klientów"></label>
          <div id="podp-kl"></div>
          <label class="pole"><span class="etykieta">E-mail (nieobowiązkowo)</span>
            <input data-pole="email" type="email" inputmode="email" autocomplete="off" value="${esc(s.email)}"></label>
          <div id="jezyk">${htmlJezyka()}</div>
        </article>

        <article class="panel" data-etapy="platnosc">
          <h2>Płatność</h2>
          <div id="waluta">${htmlWaluty()}</div>
          <div id="platnosci">${htmlPlatnosci()}</div>
          <label class="pole"><span class="etykieta">Uwagi (nieobowiązkowo)</span>
            <textarea data-pole="uwagi" rows="2">${esc(s.uwagi)}</textarea></label>
        </article>

        <div class="blad-zapisu" id="blad-zapisu" role="alert" hidden></div>
        <div class="zatwierdz" data-etapy="platnosc">
          ${edycja ? `<button type="button" class="glowny" data-akcja="zatwierdz" data-kanal="">Zapisz zmiany</button>
            <button type="button" class="link" data-akcja="zatwierdz" data-kanal="sms">Zapisz i wyślij klientowi nowe podsumowanie SMS</button>`
          : `<button type="button" class="glowny" data-akcja="zatwierdz" data-kanal="sms">Zatwierdź i wyślij SMS</button>
            <button type="button" class="whatsapp" data-akcja="zatwierdz" data-kanal="wa">Zatwierdź i wyślij WhatsApp</button>
            <button type="button" class="drugorzedny" data-akcja="zatwierdz" data-kanal="email">Zatwierdź i wyślij e-mail</button>
            <button type="button" class="link" data-akcja="zatwierdz" data-kanal="">Zatwierdź bez wiadomości</button>`}
        </div>
      </div>
    </div>
    <button type="button" class="pasek-sumy" data-akcja="do-koszyka" ${s.koszyk.length ? '' : 'hidden'}>${htmlPaska()}</button>
    <div class="pasek-etapow">${htmlPaskaEtapow()}</div>
  </section>`;
  pokazEtap();
}

function opisSumy() {
  if (s.typ !== 'wysylka') return '';
  const t = kosztTransportu();
  if (odbiorcaPlaci()) return `produkty ${kwotaTxt(sumaProduktow())}, przesyłkę opłaca odbiorca`;
  return `produkty ${kwotaTxt(sumaProduktow())} + transport ${isFinite(t) ? kwotaTxt(t) : '?'}`;
}
function htmlPaska() {
  const n = s.koszyk.length;
  return `<span>${n} ${odmiana(n, 'pozycja', 'pozycje', 'pozycji')} · zobacz zamówienie ↓</span><b>${esc(kwotaTxt(suma()))}</b>`;
}
function odswiezPasek() {
  const pe = $('.pasek-etapow'); if (pe) pe.innerHTML = htmlPaskaEtapow();
  const p = $('.pasek-sumy');
  if (!p) return;
  p.hidden = !s.koszyk.length;
  p.innerHTML = htmlPaska();
}
function odswiezPlatnosci() {
  const el = document.activeElement;
  const pole = el?.dataset?.pole === 'kwota' ? el.closest('.platnosc')?.dataset.k : null;
  const pos = pole ? el.selectionStart : 0;
  $('#platnosci').innerHTML = htmlPlatnosci();
  const w = $('#waluta');
  if (w && document.activeElement?.dataset?.pole !== 'eur') w.innerHTML = htmlWaluty();
  else { const se = $('#suma-eur'); if (se) se.textContent = isFinite(sumaEur()) ? String(sumaEur()).replace('.', ',') + ' €' : '—'; }
  if (pole) { const i = $(`.platnosc[data-k="${pole}"] [data-pole="kwota"]`); i?.focus(); i?.setSelectionRange(pos, pos); }
}
function odswiezSume() {
  $('#suma').textContent = kwotaTxt(suma());
  $('#suma-opis').textContent = opisSumy();
  odswiezPasek();
  odswiezPlatnosci();
}
function odswiezWyniki() { $('#wyniki').innerHTML = htmlWynikow(); }
function odswiezWysylke() { $('#wysylka').innerHTML = htmlWysylki(); }
function odswiezKoszyk() {
  $('#koszyk').innerHTML = htmlKoszyka();
  odswiezSume();
  const nag = $('.koszyk header');
  const w = $('[data-akcja="wyczysc"]', nag);
  if (s.koszyk.length && !w) nag.insertAdjacentHTML('beforeend', '<button type="button" class="link" data-akcja="wyczysc">Wyczyść</button>');
  if (!s.koszyk.length && w) w.remove();
}
function odswiezPozycje(li, p) {
  const c = cena(p);
  const w = wartosc(p);
  $('.poz-wartosc', li).textContent = isFinite(w) ? kwotaTxt(w) : '—';
  const r = $('.poz-rabat', li);
  const zla = !isFinite(c) && String(p.cenaTxt || '').trim();
  r.textContent = zla ? 'Nieprawidłowa cena' : opisRabatu(p);
  r.classList.toggle('blad', Boolean(zla));
  odswiezSume();
}
function ustawKlienta(k) {
  const nowyId = k ? String(k.id) : '';
  if (nowyId === s.klientId) return;
  s.klientId = nowyId;
  odswiezKoszyk();
  odswiezWyniki();
}

// ───────────────────────── zrzuty InPost ─────────────────────────

/** Kod paczkomatu z zrzutu sprawdzamy w InPost (OCR myli np. „JGO03M” z „JGOO03M”). null = brak takiego punktu, undefined = brak internetu. */
async function potwierdzPaczkomat(kod) {
  try {
    for (const k of wariantyPaczkomatu(kod)) {
      const w = await wywolaj('paczkomaty', { szukaj: k }, 15000);
      const p = (w?.punkty || []).find(x => String(x.n).toUpperCase() === k);
      if (p) return p;
    }
    return null;
  } catch { return undefined; }
}

async function wczytajZrzuty(pliki) {
  if (!pliki.length || ocrTrwa) return;
  ocrTrwa = true;
  odswiezWysylke();
  const opis = t => { const el = $('#ocr-opis'); if (el) el.textContent = t; };
  try {
    const { dane: d } = await rozpoznaj([...pliki], (p, t) => opis(p ? `${t} ${Math.round(p * 100)}%` : t));
    const znalezione = [];
    if (d.poczta) {
      s.przewoznik = 'Poczta Polska';
      s.paczkomat = ''; s.kodNadania = '';
      znalezione.push('Poczta Polska' + (d.krajNazwa ? ` (${d.krajNazwa})` : '') + (d.usluga ? ` – ${d.usluga}` : ''));
      if (d.oplacaOdbiorca) { s.oplacaOdbiorca = true; znalezione.push('przesyłkę opłaca odbiorca'); }
      if (d.pobranie > 0) {
        s.pobranieTxt = liczbaNaTekst(d.pobranie);
        s.platnosci = [{ k: uuid(), forma: POBRANIE, kwotaTxt: '', zaplacone: false }];
        znalezione.push(`za pobraniem ${kwotaTxt(d.pobranie)}`);
      }
    }
    if (d.nazwa) { s.nazwa = d.nazwa; znalezione.push('odbiorca'); }
    if (d.telefon) { s.telefon = d.telefon; znalezione.push('telefon'); }
    if (d.email) { s.email = d.email; znalezione.push('e-mail'); }
    if (d.paczkomat) { s.paczkomat = d.paczkomat; znalezione.push('paczkomat'); }
    if (d.adres) s.adres = d.adres;
    if (d.paczkomat && !d.miedzynarodowa && !d.poczta) {
      opis('Sprawdzam kod paczkomatu w InPost…');
      const p = await potwierdzPaczkomat(d.paczkomat);
      if (p) { s.paczkomat = p.n; s.adres = [p.a, p.m].filter(Boolean).join(', ') || s.adres; }
      else if (p === null) znalezione.push(`⚠︎ nie znaleziono paczkomatu ${d.paczkomat} – sprawdź kod`);
    }
    if (d.nrPrzesylki) { s.nrPrzesylki = d.nrPrzesylki; znalezione.push('nr przesyłki'); }
    if (d.kodNadania) { s.kodNadania = d.kodNadania; znalezione.push('kod nadania'); }
    if (d.miedzynarodowa && !d.poczta) {
      s.przewoznik = MIEDZYNARODOWY;
      if (s.waluta !== 'EUR') { s.waluta = 'EUR'; pobierzKurs(); }
      znalezione.push(`InPost International${d.kraj ? ' (' + d.kraj + ')' : ''} – płatność w EUR, wiadomość po angielsku`);
    }
    const k = klientPoTelefonie(s.telefon);
    if (k) { s.klientId = String(k.id); if (!s.email && k.email) s.email = k.email; }
    toast(znalezione.length ? `Odczytano: ${znalezione.join(', ')}. Sprawdź dane.` : 'Nie udało się odczytać danych – wpisz je ręcznie.', znalezione.length ? 'ok' : 'blad', 5000);
  } catch (e) {
    toast(e.message, 'blad', 7000);
  } finally {
    ocrTrwa = false;
    zachowaj();
    render(s.edytowane);
  }
}

// ───────────────────────── zdarzenia ─────────────────────────

const pozycjaZ = el => {
  const li = el.closest('li[data-k]');
  return li ? [li, s.koszyk.find(p => p.k === li.dataset.k)] : [null, null];
};
const platnoscZ = el => s.platnosci.find(p => p.k === el.closest('.platnosc')?.dataset.k);

function wejscie(e) {
  const pole = e.target.dataset.pole;
  if (!pole || pole === 'zrzuty') return;
  const v = e.target.value;
  if (pole === 'szukaj') { s.szukaj = v; odswiezWyniki(); const x = $('.wyczysc-szukaj'); if (x) x.hidden = !v; }
  else if (pole === 'telefon') {
    s.telefon = v;
    const k = klientPoTelefonie(v);
    if (k) {
      if (!s.nazwa && k.nazwa) { s.nazwa = k.nazwa; $('[data-pole="nazwa-klienta"]').value = k.nazwa; }
      if (!s.email && k.email) { s.email = k.email; $('[data-pole="email"]').value = k.email; }
    }
    // przy edycji zamówienia nowy numer to zwykle poprawka telefonu tego samego klienta – klient zostaje
    ustawKlienta(k || (biezacyKlient() && (s.tryb === 'edycja' || !telefonE164(biezacyKlient().telefon)) ? biezacyKlient() : null));
    const pp = $('#podp-kl'); if (pp) pp.innerHTML = k ? '' : htmlPodpowiedzi(v, { wybranyId: s.klientId });
    $('#opis-klienta').textContent = opisKlienta();
    const j = $('#jezyk'); if (j && !s.jezyk) j.innerHTML = htmlJezyka();
  } else if (pole === 'nazwa-klienta') {
    s.nazwa = v;
    const pp = $('#podp-kl'); if (pp) pp.innerHTML = htmlPodpowiedzi(v, { wybranyId: s.klientId });
    const k = dane.klienci.find(x => x.nazwa && kluczNazwy(x.nazwa) === kluczNazwy(v));
    if (k && String(k.id) !== s.klientId) {
      ustawKlienta(k);
      if (k.telefon) { s.telefon = telefonE164(k.telefon) || k.telefon; $('[data-pole="telefon"]').value = s.telefon; }
      if (!s.email && k.email) { s.email = k.email; $('[data-pole="email"]').value = k.email; }
      $('#opis-klienta').textContent = opisKlienta();
    }
  } else if (['email', 'uwagi', 'adres', 'nrPrzesylki', 'kodNadania'].includes(pole)) s[pole] = v;
  else if (pole === 'paczkomat') s.paczkomat = v.toUpperCase();
  else if (pole === 'punkt') s.punkt = v.toUpperCase().trim();
  else if (pole === 'pobranie') s.pobranieTxt = v;
  else if (pole === 'oplacaOdbiorca') { s.oplacaOdbiorca = e.target.checked; zachowaj(); render(); return; }
  else if (pole === 'transport') { s.transportTxt = v; $('#suma').textContent = kwotaTxt(suma()); $('#suma-opis').textContent = opisSumy(); odswiezPasek(); odswiezPlatnosci(); }
  else if (pole === 'kwota') { const p = platnoscZ(e.target); if (p) { p.kwotaTxt = v; odswiezPlatnosci(); } }
  else if (pole === 'eur') { s.eurTxt = v; const se = $('#suma-eur'); if (se) se.textContent = isFinite(sumaEur()) ? String(sumaEur()).replace('.', ',') + ' €' : '—'; }
  else if (pole === 'zaplacone') { const p = platnoscZ(e.target); if (p) { p.zaplacone = e.target.checked; odswiezPlatnosci(); } }
  else {
    const [li, p] = pozycjaZ(e.target);
    if (!p) return;
    if (pole === 'ilosc') p.iloscTxt = v;
    if (pole === 'cena') p.cenaTxt = v;
    if (pole === 'nazwa') p.nazwa = v;
    if (pole === 'uwaga') p.uwaga = v;
    if (pole === 'spoza') { p.spoza = v; p.grupa = grupaSpoza(v)?.nazwa || ''; e.target.classList.toggle('brak', !v); }
    odswiezPozycje(li, p);
  }
  zachowaj();
}

function zmiana(e) {
  const pole = e.target.dataset.pole;
  if (pole === 'zrzuty') { wczytajZrzuty(e.target.files); return; }
  if (pole === 'data') {
    const v = e.target.value || '';
    s.data = s.tryb === 'edycja' ? v : (v !== dataLok() ? v : '');
    zachowaj();
    if (s.tryb === 'edycja') {
      const b = $('.zapisz-gora');
      if (b) { b.classList.add('zmieniono'); b.focus({ preventScroll: true }); }
      toast('Zmieniono datę – dotknij „Zapisz zmiany” u góry.', 'ok', 4000);
    }
    return;
  }
  if (pole === 'zaplacone') { wejscie(e); return; }
  if (pole === 'przewoznikInny') { s.przewoznik = e.target.value; zachowaj(); odswiezWysylke(); return; }
  if (pole !== 'cena') return;
  const [li, p] = pozycjaZ(e.target);
  if (!p || !/%/.test(p.cenaTxt || '')) return;
  const c = cena(p);
  if (isFinite(c)) { p.cenaTxt = liczbaNaTekst(c); e.target.value = p.cenaTxt; odswiezPozycje(li, p); zachowaj(); }
}

/** Pozycja spoza cennika: od razu okno z grupą (kartoteka zbiorcza w Subiekcie), nazwą, ceną, ilością i uwagą. */
let ostatniaGrupaSpoza = '';
async function dodajSpoza(w = {}) {
  const g = w.spoza ?? ostatniaGrupaSpoza;
  const html = `<div class="spoza-okno">
    <label class="pole"><span class="etykieta">Grupa w Subiekcie</span>
      <select name="spoza">${g ? '' : '<option value="">– wybierz –</option>'}${GRUPY_SPOZA.map(x => `<option value="${x.k}"${x.k === g ? ' selected' : ''}>${esc(x.k + ' ' + x.nazwa)}</option>`).join('')}</select></label>
    <label class="pole"><span class="etykieta">Nazwa produktu</span><input name="nazwa" value="${esc(w.nazwa || '')}" autocomplete="off" placeholder="np. Kolczyki z piór"></label>
    <div class="spoza-rzad">
      <label class="pole"><span class="etykieta">Cena szt. (zł)</span><input name="cena" inputmode="decimal" value="${esc(w.cena || '')}" autocomplete="off" placeholder="0,00"></label>
      <label class="pole"><span class="etykieta">Ilość</span><input name="ilosc" inputmode="decimal" value="${esc(w.ilosc || '1')}" autocomplete="off"></label>
    </div>
    <label class="pole"><span class="etykieta">Uwaga (opcjonalnie)</span><input name="uwaga" value="${esc(w.uwaga || '')}" autocomplete="off" placeholder="np. kolor, rozmiar, od kogo"></label>
    ${w.blad ? `<p class="komunikat blad">${esc(w.blad)}</p>` : '<p class="podpowiedz">Na paragonie w Subiekcie: kartoteka zbiorcza grupy z tą ceną; nazwa i uwaga trafią do uwag paragonu.</p>'}
  </div>`;
  const ok = await okno('Pozycja spoza cennika', html, [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Dodaj', wartosc: true, klasa: 'glowny' }]);
  const f = $('#okno form');
  const v = n => String(f?.elements[n]?.value || '').trim();
  const dane = { spoza: v('spoza'), nazwa: v('nazwa'), cena: v('cena'), ilosc: v('ilosc') || '1', uwaga: v('uwaga') };
  if (!ok) return;
  const c = liczba(dane.cena), n = liczba(dane.ilosc);
  const blad = !dane.spoza ? 'Wybierz grupę.' : !dane.nazwa ? 'Wpisz nazwę produktu.' : !(isFinite(c) && c >= 0 && dane.cena) ? 'Wpisz cenę.' : !(n > 0) ? 'Sprawdź ilość.' : '';
  if (blad) { dodajSpoza({ ...dane, blad }); return; }
  ostatniaGrupaSpoza = dane.spoza;
  s.koszyk.push({ k: uuid(), symbol: '', spoza: dane.spoza, nazwa: dane.nazwa, grupa: grupaSpoza(dane.spoza)?.nazwa || '', jm: 'szt.', cena_cennik: '',
    iloscTxt: liczbaNaTekst(n), cenaTxt: liczbaNaTekst(c), uwaga: dane.uwaga });
  odswiezKoszyk(); zachowaj();
  toast(`Dodano: ${dane.nazwa} – ${kwotaTxt(zaokr(c * n))}`, 'ok', 2500);
}

function dodaj(symbol) {
  const prod = produktSymbolu(symbol);
  if (!prod) return;
  const jest = s.koszyk.find(p => p.symbol === symbol && !String(p.cenaTxt || '').trim());
  if (jest) jest.iloscTxt = liczbaNaTekst((ilosc(jest) || 0) + 1);
  else s.koszyk.push({ k: uuid(), symbol, nazwa: prod.nazwa, grupa: prod.kategoria, jm: prod.jm, cena_cennik: prod.cena, iloscTxt: '1', cenaTxt: '' });
  odswiezKoszyk();
  odswiezWyniki();
  toast(`Dodano: ${prod.nazwa}`, 'ok', 1500);
}

async function klik(e) {
  const b = e.target.closest('[data-akcja]');
  if (!b) return;
  const akcja = b.dataset.akcja;
  if (akcja === 'etap') { idzDoEtapu(b.dataset.etap); return; }
  if (akcja === 'etap-wstecz' || akcja === 'etap-dalej') {
    const l = etapy(), i = l.indexOf(etap());
    if (akcja === 'etap-dalej' && etap() === 'produkty' && !s.koszyk.length) { toast('Dodaj co najmniej jeden produkt.', 'blad', 3000); return; }
    idzDoEtapu(l[Math.max(0, Math.min(l.length - 1, i + (akcja === 'etap-dalej' ? 1 : -1)))]);
    return;
  }
  if (akcja === 'qr-platnosc') { await pokazQrPlatnosci(); return; }
  if (akcja === 'wybierz-klienta') {
    const k = klientId(b.dataset.id);
    if (!k) return;
    ustawKlienta(k);
    s.nazwa = k.nazwa || '';
    if (k.telefon) s.telefon = telefonE164(k.telefon) || k.telefon;
    if (k.email) s.email = k.email;
    [['nazwa-klienta', s.nazwa], ['telefon', s.telefon], ['email', s.email]].forEach(([pole, v]) => { const el = $(`[data-pole="${pole}"]`); if (el) el.value = v; });
    $('#podp-kl').innerHTML = '';
    $('#opis-klienta').textContent = opisKlienta();
    zachowaj();
    return;
  }
  if (akcja === 'dodaj') dodaj(b.dataset.symbol);
  else if (akcja === 'wyczysc-szukaj') {
    s.szukaj = ''; zachowaj();
    const i = $('[data-pole=szukaj]'); i.value = ''; b.hidden = true; odswiezWyniki(); i.focus();
  }
  else if (akcja === 'do-koszyka') $('#panel-koszyka').scrollIntoView({ behavior: 'smooth', block: 'start' });
  else if (akcja === 'typ') {
    s.typ = b.dataset.typ;
    $$('.typ-sprzedazy .chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.typ === s.typ)));
    setTimeout(pokazEtap);
    odswiezWysylke();
    odswiezSume();
    odswiezMagazyn();
  } else if (akcja === 'przewoznik') {
    // „Inny przewoźnik”: zostaje wybrany wcześniej z listy (DPD, DHL…), inaczej „Inny”
    s.przewoznik = b.dataset.v === 'Inny' && !czyInPost(s.przewoznik) && s.przewoznik !== 'Poczta Polska' ? s.przewoznik : b.dataset.v;
    if (s.przewoznik === MIEDZYNARODOWY && s.waluta !== 'EUR') { s.waluta = 'EUR'; pobierzKurs(); odswiezPlatnosci(); }
    zachowaj(); odswiezWysylke();
    const j = $('#jezyk'); if (j) j.innerHTML = htmlJezyka();
  } else if (akcja === 'bl-paczka') {
    blPaczka();
  } else if (akcja === 'waluta') {
    s.waluta = b.dataset.v;
    if (s.waluta === 'EUR') pobierzKurs(); else { s.eurTxt = ''; s.eurKorekta = 0; }
    odswiezPlatnosci();
    const j = $('#jezyk'); if (j) j.innerHTML = htmlJezyka();
  } else if (akcja === 'jezyk') {
    s.jezyk = b.dataset.v;
    const j = $('#jezyk'); if (j) j.innerHTML = htmlJezyka();
  } else if (akcja === 'realizuje') {
    s.realizuje = s.realizuje === b.dataset.osoba ? '' : b.dataset.osoba;
    $$('[data-akcja="realizuje"]').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.osoba === s.realizuje)));
    odswiezMagazyn();
  } else if (akcja === 'magazyn') {
    s.magazyn = magazynZamowienia() === b.dataset.mag && s.magazyn ? '' : b.dataset.mag;
    odswiezMagazyn(); zachowaj();
  } else if (akcja === 'grupa') {
    s.grupa = s.grupa === b.dataset.grupa ? '' : b.dataset.grupa;
    $$('.grupy .chip').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.grupa === s.grupa)));
    odswiezWyniki();
  } else if (akcja === 'spoza') {
    dodajSpoza();
  } else if (akcja === 'usun' && b.closest('.platnosc')) {
    // obsługiwane niżej jako usun-platnosc
  } else if (akcja === 'usun' || akcja === 'minus' || akcja === 'plus') {
    const [li, p] = pozycjaZ(b);
    if (!p) return;
    if (akcja === 'usun') { s.koszyk = s.koszyk.filter(x => x !== p); odswiezKoszyk(); odswiezWyniki(); }
    else {
      const n = Math.max(1, Math.round(((ilosc(p) || 0) + (akcja === 'plus' ? 1 : -1)) * 1000) / 1000);
      p.iloscTxt = liczbaNaTekst(n);
      $('[data-pole="ilosc"]', li).value = p.iloscTxt;
      odswiezPozycje(li, p);
      odswiezWyniki();
    }
  } else if (akcja === 'wyczysc') {
    s.koszyk = [];
    odswiezKoszyk();
    odswiezWyniki();
  } else if (akcja === 'forma') {
    const p = platnoscZ(b);
    if (p) { p.forma = b.dataset.forma; if (ZAPLACONE_ZAWSZE.has(p.forma)) p.zaplacone = true; else p.zaplacone = false; odswiezPlatnosci(); }
  } else if (akcja === 'podziel') {
    // poprzednia „reszta” dostaje wyliczoną kwotę, nowy wiersz przejmuje resztę
    const kw = kwotyPlatnosci();
    s.platnosci.forEach((p, i) => { if (kw[i].auto) p.kwotaTxt = liczbaNaTekst(kw[i].kwota); });
    const uzyte = new Set(s.platnosci.map(p => p.forma));
    const forma = ['Gotówka', 'BLIK', 'Przelew', 'Karta'].find(f => !uzyte.has(f)) || 'Gotówka';
    s.platnosci.push({ k: uuid(), forma, kwotaTxt: '', zaplacone: ZAPLACONE_ZAWSZE.has(forma) });
    const ost = s.platnosci[s.platnosci.length - 2];
    ost.kwotaTxt = '';   // pierwsza część do wpisania, ostatnia liczy się sama
    odswiezPlatnosci();
    $(`.platnosc[data-k="${ost.k}"] [data-pole="kwota"]`)?.focus();
  } else if (akcja === 'usun-platnosc') {
    const p = platnoscZ(b);
    s.platnosci = s.platnosci.filter(x => x !== p);
    if (s.platnosci.length === 1) s.platnosci[0].kwotaTxt = '';
    odswiezPlatnosci();
  } else if (akcja === 'wyczysc-wysylke') {
    Object.assign(s, { paczkomat: '', adres: '', nrPrzesylki: '', kodNadania: '', klientId: '', telefon: '', nazwa: '', email: '' });
    zachowaj();
    render();
    toast('Wyczyszczono dane wysyłki i klienta.', 'ok', 2000);
    return;
  } else if (akcja === 'wyczysc-wszystko') {
    if (!(await okno('Wyczyścić zamówienie?', '<p>Znikną produkty, dane klienta, wysyłki i płatności z tego szkicu. Zapisane zamówienia zostają bez zmian.</p>',
      [{ etykieta: 'Zostaw', wartosc: false, klasa: 'drugorzedny', autofocus: true }, { etykieta: 'Wyczyść', wartosc: true, klasa: 'niebezpieczny' }]))) return;
    s = { ...pusty(), typ: s.typ, realizuje: s.realizuje };
    zachowaj();
    render();
    return;
  } else if (akcja === 'zatwierdz') {
    await zatwierdz(b.dataset.kanal, b);
    return;
  }
  zachowaj();
}

// ───────────────────────── edycja ─────────────────────────

function zaladujDoEdycji(id) {
  const z = zamowienie(id);
  if (!z) return false;
  const poz = pozycjeZamowienia(z.id);
  const k = klientId(z.klient_id);
  const trans = poz.find(p => czyTransport(p.symbol));
  let platnosci = [];
  try { platnosci = JSON.parse(z.platnosci || '[]'); } catch { /* starsze zamówienie */ }
  if (!platnosci.length) platnosci = [{ forma: ['Mieszana', ''].includes(z.forma_platnosci) ? 'Przelew' : z.forma_platnosci, kwota: num(z.suma_brutto), zaplacone: z.status === STATUSY.oplacone }];
  const [paczkomat, ...resztaAdresu] = /^[A-Z]{2,3}[A-Z0-9]{2,9}(,|$)/.test(String(z.adres_dostawy || '')) ? String(z.adres_dostawy).split(/,\s*/) : ['', z.adres_dostawy || ''];
  s = {
    ...pusty(), tryb: 'edycja', edytowane: z.id, typ: z.typ === 'wysylka' || trans || z.dostawa ? 'wysylka' : 'miejsce',
    koszyk: poz.filter(p => !czyTransport(p.symbol)).map(p => ({
      k: uuid(), posId: p.id, ...(grupaSymbolu(p.symbol) ? { symbol: '', spoza: grupaSymbolu(p.symbol).k } : { symbol: p.symbol || '' }), uwaga: p.uwagi || '',
      nazwa: p.nazwa, grupa: p.kategoria || '', jm: p.jm || 'szt.',
      cena_cennik: p.cena_cennik === '' ? '' : num(p.cena_cennik), iloscTxt: liczbaNaTekst(num(p.ilosc)),
      cenaTxt: p.symbol && p.cena_cennik !== '' && num(p.cena) === cenaKlienta(k, p.symbol, num(p.cena_cennik)) ? '' : liczbaNaTekst(num(p.cena)),
    })),
    transPosId: trans?.id || '', transportTxt: trans ? liczbaNaTekst(num(trans.cena)) : (num(z.koszt_dostawy) ? liczbaNaTekst(num(z.koszt_dostawy)) : ''),
    klientId: k ? String(k.id) : '', telefon: k?.telefon || '', nazwa: k?.nazwa || '', email: k?.email || '', uwagi: z.uwagi || '',
    przewoznik: z.przewoznik || (/poczta/i.test(z.dostawa || '') ? 'Poczta Polska' : 'InPost'),
    paczkomat: !czyInPost(z.przewoznik) ? '' : paczkomat, punkt: z.punkt_odbioru || '', kurierCsv: z.kurier_csv || '',
    adres: !czyInPost(z.przewoznik) ? String(z.adres_dostawy || '') : resztaAdresu.join(', '),
    oplacaOdbiorca: z.oplaca_odbiorca === 'tak', pobranieTxt: (() => { const p = platnosci.find(x => x.forma === POBRANIE); return p ? liczbaNaTekst(num(p.kwota)) : ''; })(),
    // suma w euro liczy się od nowa po zmianie produktów / transportu (wcześniej zostawała stara – np. 0034-1226-T4)
    waluta: z.waluta === 'EUR' ? 'EUR' : 'PLN', eurTxt: '', kursZam: z.waluta === 'EUR' && num(z.kurs) > 0 ? num(z.kurs) : '',
    eurKorekta: z.waluta === 'EUR' && num(z.kurs) > 0 && z.suma_eur !== '' && z.suma_eur != null ? num(z.suma_eur) - Math.round(num(z.suma_brutto) / num(z.kurs)) : 0, jezyk: z.jezyk || '', nrPrzesylki: z.nr_przesylki || '', kodNadania: z.kod_nadania || '', realizuje: z.realizuje || '', magazyn: z.magazyn ? symbolMagazynu(z.magazyn) : '', data: String(z.data || '').slice(0, 10),
    platnosci: platnosci.map((p, i) => ({ k: uuid(), forma: p.forma, kwotaTxt: i === platnosci.length - 1 ? '' : liczbaNaTekst(num(p.kwota)), zaplacone: Boolean(p.zaplacone) })),
  };
  return true;
}

// ───────────────────────── zapis ─────────────────────────

function sprawdz(kanal) {
  if (!s.koszyk.length) return 'Dodaj przynajmniej jeden produkt.';
  for (const p of s.koszyk) {
    if (!String(p.nazwa || '').trim()) return 'Wpisz nazwę pozycji spoza cennika.';
    if (!p.symbol && !p.spoza) return `Wybierz grupę w Subiekcie dla „${String(p.nazwa).trim()}” (pozycja spoza cennika).`;
    if (!(ilosc(p) > 0)) return `Sprawdź ilość: ${p.nazwa}.`;
    if (!isFinite(cena(p)) || cena(p) < 0) return `Sprawdź cenę: ${p.nazwa}.`;
  }
  if (s.typ === 'wysylka') {
    if (!isFinite(kosztTransportu()) || kosztTransportu() < 0) return 'Sprawdź kwotę transportu.';
    const naPobranie = kwotyPlatnosci().filter(p => p.forma === POBRANIE).reduce((a, p) => a + p.kwota, 0);
    if (naPobranie > 0 && String(s.pobranieTxt || '').trim() && Math.abs(liczba(s.pobranieTxt) - naPobranie) > 0.009) {
      return `Kwota pobrania w e-nadawcy (${kwotaTxt(liczba(s.pobranieTxt))}) różni się od kwoty „za pobraniem” w zamówieniu (${kwotaTxt(zaokr(naPobranie))}). Popraw produkty lub kwotę – albo przesyłkę w e-nadawcy.`;
    }
    if (czyInPost(s.przewoznik) && !s.paczkomat.trim() && !s.adres.trim()) return 'Wpisz paczkomat albo adres dostawy.';
    if (!czyInPost(s.przewoznik) && !s.adres.trim()) return 'Wpisz adres dostawy.';
  }
  if (s.telefon && !telefonE164(s.telefon)) return 'Sprawdź numer telefonu klienta.';
  if (kanal === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim())) return 'Wpisz e-mail klienta, żeby wysłać wiadomość e-mailem.';
  if (kanal && kanal !== 'email' && !telefonE164(s.telefon)) return `Wpisz telefon klienta, żeby wysłać ${kanal === 'wa' ? 'WhatsApp' : 'SMS'}.`;
  if (s.waluta === 'EUR' && !(sumaEur() > 0)) return navigator.onLine ? 'Brak kursu euro – wpisz kwotę w euro albo spróbuj za chwilę.' : 'Bez internetu nie ma kursu euro – wpisz kwotę w euro ręcznie.';
  if (s.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim())) return 'Sprawdź adres e-mail.';
  const kw = kwotyPlatnosci();
  if (kw.some(p => !isFinite(p.kwota) || p.kwota < 0)) return 'Sprawdź kwoty płatności – suma części nie może przekraczać kwoty zamówienia.';
  if (Math.abs(kw.reduce((a, p) => a + p.kwota, 0) - suma()) > 0.009) return 'Kwoty płatności nie sumują się do kwoty zamówienia.';
  return '';
}

/** Zapisuje bieżące zamówienie (stan „s”) do kolejki synchronizacji. Zwraca numer, tryb edycji i zapisane wiersze. */
async function zapiszStan() {
    const u = ustawienia();
    const edycja = s.tryb === 'edycja';
    const stare = edycja ? zamowienie(s.edytowane) : null;
    const numer = edycja ? s.edytowane : nastepnyNumer();
    const paczki = { KLIENCI: [], ZAMOWIENIA: [], ZAMOWIENIA_POZ: [] };

    // klient: wybrany, po telefonie albo e-mailu, inaczej nowy
    let klientIdZ = '';
    let nowy = '';
    const tel = telefonE164(s.telefon);
    const email = s.email.trim();
    let nazwa = s.nazwa.trim();
    const adresKlienta = s.typ === 'wysylka' ? [s.paczkomat.trim(), s.adres.trim()].filter(Boolean).join(', ') : '';
    // sprzedaż na miejscu za gotówkę bez danych klienta → wspólny klient „Nieznany” (jeden wpis, nie nowy przy każdej sprzedaży)
    if (!tel && !email && !nazwa && !biezacyKlient() && s.typ !== 'wysylka' && kwotyPlatnosci().every(p => p.forma === 'Gotówka')) nazwa = 'Nieznany';
    if (tel || nazwa || email) {
      const k = biezacyKlient() || (tel && klientPoTelefonie(tel)) || (email && dane.klienci.find(x => String(x.email || '').toLowerCase() === email.toLowerCase()))
        || klientPoNazwie(nazwa, tel, email) || null;
      if (k) {
        klientIdZ = k.id;
        const uzup = {};
        // przy edycji zamówienia zmiana imienia, e-maila lub telefonu to poprawka danych tego klienta – zapisujemy ją;
        // przy nowym zamówieniu tylko uzupełniamy brakujące dane (np. „Ania” nie nadpisze „Anna Kowalska”)
        if (nazwa && (edycja ? k.nazwa !== nazwa : !k.nazwa)) uzup.nazwa = nazwa;
        if (email && (edycja ? String(k.email || '').toLowerCase() !== email.toLowerCase() : !k.email)) uzup.email = email;
        if (tel && (edycja ? telefonE164(k.telefon) !== tel : !k.telefon)) uzup.telefon = tel;
        if (adresKlienta && k.adres !== adresKlienta) uzup.adres = adresKlienta;
        if (Object.keys(uzup).length) paczki.KLIENCI.push({ ...k, ...uzup });
      } else {
        klientIdZ = uuid();
        nowy = 'tak';
        paczki.KLIENCI.push({ id: klientIdZ, symbol_sgt: '', nazwa, nip: '', email, telefon: tel, miasto: '', zrodlo: 'stoisko', adres: adresKlienta });
      }
    }

    // pozycje: przy edycji zostają dotychczasowe numery, usunięte dostają status „usunięta”
    const istniejace = edycja ? pozycjeZamowienia(numer) : [];
    let nastepny = Math.max(0, ...istniejace.map(p => Number(String(p.id).split('-').pop()) || 0)) + 1;
    const noweId = () => `${numer}-${nastepny++}`;
    const wierszPoz = (id, p) => {
      const c = cena(p);
      const cennik = p.cena_cennik === '' ? '' : num(p.cena_cennik);
      return { id, zamowienie_id: numer, symbol: p.symbol || symbolSpoza(p.spoza, podmiotKoszyka(p)), podmiot: podmiotKoszyka(p), nazwa: String(p.nazwa).trim(),
        kategoria: p.grupa || '', podkategoria: '', uwagi: p.symbol ? '' : String(p.uwaga || '').trim(),
        ilosc: ilosc(p), jm: p.jm || 'szt.', cena_cennik: cennik, cena: c, cena_reczna: cennik === '' || Math.abs(cennik - c) >= 0.005,
        wartosc: wartosc(p), status: '' };
    };
    const uzyteId = new Set();
    s.koszyk.forEach(p => {
      const id = p.posId && istniejace.some(x => x.id === p.posId) ? p.posId : noweId();
      uzyteId.add(id);
      paczki.ZAMOWIENIA_POZ.push(wierszPoz(id, p));
    });
    const transport = kosztTransportu();
    if (s.typ === 'wysylka' && !odbiorcaPlaci()) {
      const id = s.transPosId && istniejace.some(x => x.id === s.transPosId) ? s.transPosId : noweId();
      uzyteId.add(id);
      paczki.ZAMOWIENIA_POZ.push({ id, zamowienie_id: numer, symbol: SYMBOL_TRANSPORTU, podmiot: '', nazwa: 'Transport', kategoria: 'Usługi', podkategoria: '',
        ilosc: 1, jm: 'szt.', cena_cennik: '', cena: transport, cena_reczna: false, wartosc: transport, status: '' });
    }
    istniejace.filter(p => !uzyteId.has(p.id)).forEach(p => paczki.ZAMOWIENIA_POZ.push({ ...p, status: 'usunięta' }));

    const kw = kwotyPlatnosci();
    const zapl = zaplaconoNaMiejscu(kw);
    const razem = suma();
    const formy = [...new Set(kw.filter(p => p.kwota > 0).map(p => p.forma))];
    const sumaFormy = f => zaokr(kw.filter(p => p.forma === f).reduce((a, p) => a + p.kwota, 0));
    const wysylka = s.typ === 'wysylka';
    const kp = kwotyKoszyka();
    paczki.ZAMOWIENIA.push({
      ...(stare || {}),
      // podmiot zamówienia: INCO, a gdy są w nim same produkty OFI – OFI; kwoty obu części w suma_inco / suma_ofi
      id: numer, urzadzenie: stare?.urzadzenie || u.kto, podmiot: kp.OFI > 0 && !(kp.INCO > 0) ? 'OFI' : 'INCO', suma_inco: kp.INCO, suma_ofi: kp.OFI, zrodlo: stare?.zrodlo || 'stoisko',
      data: s.data || stare?.data || dataLok(), klient_id: klientIdZ, klient_nowy: stare ? stare.klient_nowy : nowy,
      // wydarzenie (wybrane na ekranie „Nowe”) dotyczy tylko sprzedaży na miejscu
      wydarzenie: stare ? (stare.wydarzenie || '') : (wysylka ? '' : u.wydarzenie), wydarzenie_id: stare ? (stare.wydarzenie_id || '') : (wysylka ? '' : (u.wydarzenie_id || '')), magazyn: magazynZamowienia(),
      typ: wysylka ? 'wysylka' : 'miejsce',
      forma_platnosci: formy.length > 1 ? 'Mieszana' : (formy[0] || kw[0].forma),
      platnosci: JSON.stringify(kw.map(p => ({ forma: p.forma, kwota: p.kwota, zaplacone: ZAPLACONE_ZAWSZE.has(p.forma) || Boolean(p.zaplacone) }))),
      kw_gotowka: sumaFormy('Gotówka'), kw_blik: sumaFormy('BLIK'), kw_przelew: zaokr(sumaFormy('Przelew') + sumaFormy(POBRANIE)), kw_karta: sumaFormy('Karta'), kw_revolut: sumaFormy('Revolut'),
      zaplacono: zapl, suma_brutto: razem, wartosc_produktow: sumaProduktow(),
      dostawa_id: '', dostawa: wysylka ? (!czyInPost(s.przewoznik) ? s.przewoznik + (s.punkt.trim() ? ' – punkt odbioru' : '') : (s.paczkomat.trim() ? 'Paczkomat ' : 'Kurier ') + (s.przewoznik || 'InPost')) : '',
      przewoznik: wysylka ? s.przewoznik : '', oplaca_odbiorca: odbiorcaPlaci() ? 'tak' : '',
      punkt_odbioru: wysylka && !czyInPost(s.przewoznik) ? s.punkt.trim() : '',
      kurier_csv: wysylka ? (s.kurierCsv || (stare ? stare.kurier_csv || '' : '')) : '',
      koszt_dostawy: wysylka ? transport : 0,
      adres_dostawy: wysylka ? (!czyInPost(s.przewoznik) ? s.adres.trim() : [s.paczkomat.trim(), s.adres.trim()].filter(Boolean).join(', ')) : '',
      waluta: s.waluta === 'EUR' ? 'EUR' : '', kurs: s.waluta === 'EUR' ? (stare?.waluta === 'EUR' && stare.kurs ? stare.kurs : kursEur() || '') : '', suma_eur: s.waluta === 'EUR' ? sumaEur() : '',
      // gotówka w euro: ile euro faktycznie wpłynęło do kasy (kw_gotowka zostaje w zł – do zestawień)
      gotowka_eur: s.waluta === 'EUR' && sumaFormy('Gotówka') > 0
        ? (zaokr(sumaFormy('Gotówka')) >= zaokr(razem) - 0.005 ? sumaEur() : Math.round(sumaFormy('Gotówka') / (kursEur() || 1))) : '',
      jezyk: jezykWiadomosci(),
      nr_przesylki: wysylka ? s.nrPrzesylki.trim() : '', kod_nadania: wysylka ? s.kodNadania.trim() : '',
      realizuje: wysylka ? s.realizuje : '',
      status: stare?.status === STATUSY.anulowane ? stare.status : (zapl >= razem - 0.005 ? STATUSY.oplacone : STATUSY.czeka),
      nr_dok_sgt: stare?.nr_dok_sgt || '', uwagi: s.uwagi.trim(),
    });

    await sync.zapisz(Object.entries(paczki).map(([karta, wiersze]) => ({ karta, wiersze })));
    if (!edycja) zapamietajNumer(numer);
    await wczytaj();
    return { numer, edycja, paczki };
}

/**
 * Zapis z prostego ekranu (tryb Grażynki): sprzedaż na miejscu.
 * koszyk – pozycje w formacie ekranu „Nowe” ({ symbol, nazwa, grupa, jm, cena_cennik, iloscTxt, cenaTxt }).
 * platnosci – [{ forma, kwotaTxt, zaplacone }]; ostatnia bez kwoty = reszta (podzielona płatność).
 */
/** Kod QR do zapłaty dla ekranu „Na miejscu” (prosty): ten sam panel co w formularzu, na chwilowym stanie koszyka. */
export async function qrProste({ koszyk, platnosci, klientId, magazyn }) {
  const poprzedni = s;
  s = { ...pusty(), typ: 'miejsce', magazyn: magazyn || '', klientId: klientId || '',
    koszyk: koszyk.map(p => ({ k: uuid(), posId: '', ...p })),
    platnosci: platnosci.map((x, i, l) => ({ k: uuid(), forma: x.forma, kwotaTxt: i === l.length - 1 ? '' : String(x.kwotaTxt || ''), zaplacone: false })) };
  try { await pokazQrPlatnosci(); } finally { s = poprzedni; }
}

export async function zapiszProste({ koszyk, forma, zaplacone, platnosci, telefon, nazwa, magazyn, klientId: idKlienta }) {
  const poprzedni = s;
  s = { ...pusty(), typ: 'miejsce', magazyn: magazyn || '', telefon: telefon || '', nazwa: nazwa || '', klientId: idKlienta || '',
    koszyk: koszyk.map(p => ({ k: uuid(), posId: '', ...p })),
    platnosci: (platnosci && platnosci.length ? platnosci : [{ forma, kwotaTxt: '', zaplacone }])
      .map((x, i, l) => ({ k: uuid(), forma: x.forma, kwotaTxt: i === l.length - 1 ? '' : String(x.kwotaTxt || ''), zaplacone: Boolean(x.zaplacone) })) };
  try {
    const blad = sprawdz('');
    if (blad) throw new Error(blad);
    return (await zapiszStan()).numer;
  } finally {
    s = poprzedni;
  }
}

/** Błąd widoczny przy przyciskach (zostaje, dopóki go nie poprawisz) + komunikat i przejście do pola. */
function pokazBlad(blad) {
  const el = $('#blad-zapisu');
  if (el) { el.textContent = blad; el.hidden = !blad; }
  if (!blad) return;
  toast(blad, 'blad', 7000);
  const pole = /telefon/i.test(blad) ? 'telefon' : /e-mail/i.test(blad) ? 'email' : /paczkomat|adres/i.test(blad) ? 'paczkomat' : '';
  const p = pole && $(`[data-pole="${pole}"]`);
  if (p) { p.scrollIntoView({ block: 'center' }); p.focus(); p.classList.add('pole-blad'); setTimeout(() => p.classList.remove('pole-blad'), 4000); }
}

async function zatwierdz(kanal, przycisk) {
  if (zapisuje) return;
  const blad = sprawdz(kanal);
  pokazBlad(blad);
  if (blad) return;
  zapisuje = true;
  przycisk.disabled = true;
  try {
    const { numer, edycja, paczki } = await zapiszStan();
    if (edycja) {
      s = wczytajSzkic();
    } else {
      const forma = s.platnosci[0]?.forma || 'Przelew';
      s = { ...pusty(), typ: s.typ, przewoznik: s.przewoznik, realizuje: s.realizuje, waluta: s.waluta, platnosci: [{ k: uuid(), forma, kwotaTxt: '', zaplacone: ZAPLACONE_ZAWSZE.has(forma) }] };
      zachowaj();
    }
    const ile = paczki.ZAMOWIENIA_POZ.filter(p => p.status !== 'usunięta').length;
    toast(`${edycja ? 'Zapisano zmiany' : 'Zapisano zamówienie'} ${numer} (${ile} ${odmiana(ile, 'pozycja', 'pozycje', 'pozycji')}).`, 'ok');
    location.hash = `#zamowienie/${encodeURIComponent(numer)}${kanal ? '/' + kanal : ''}`;
  } catch (err) {
    console.error(err);
    pokazBlad('Nie udało się zapisać zamówienia: ' + (err?.message || err) + ' – spróbuj jeszcze raz; jeśli się powtarza, wyślij zrzut tego komunikatu.');
  } finally {
    zapisuje = false;
    przycisk.disabled = false;
  }
}

export const ekran = { render, klik, wejscie, zmiana };
