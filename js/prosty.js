// Prosty ekran sprzedaży na miejscu krok po kroku – produkty ze zdjęciami, sprawdzenie koszyka, płatność, klient i SMS.
// Duże przyciski, jasne komunikaty. Dwa warianty:
//  • tryb Grażynki (#prosty): 3 kategorie, gotówka / BLIK / podzielona, stan magazynu GR;
//  • „Na miejscu” dla Dariusa i tokenu wspólnego (#miejsce): wszystkie kategorie, pozycja spoza cennika, rabat „10%”,
//    ceny stałego klienta, karta, przelew i kody QR, SMS albo WhatsApp; magazyn INC (Elsterska), wydarzenie z ekranu „Nowe”.

import { $, esc, kwotaTxt, liczba, liczbaNaTekst, uuid, toast, okno, normalizuj, bezSkoku } from './util.js';
import { dane, zamowienie, pozycjeZamowienia, telefonE164, klient, kluczNazwy, zamowieniaKlienta } from './dane.js';
import { htmlPodpowiedzi } from './podpowiedzi.js';

/** Grażynka widzi w podpowiedziach tylko swoich klientów (dodanych u niej albo z zakupami z jej magazynu). */
const jejKlient = k => /grażynka/i.test(String(k.kto || '')) || zamowieniaKlienta(k.id).some(z => z.magazyn === 'GR');
import { ustawienia, trybProsty } from './api.js';
import { trescWiadomosci, linkSms, linkWhatsApp, otworzLink } from './wiadomosc.js';
import { zapiszProste, qrProste } from './nowe.js';
import { GRUPY_SPOZA, grupaSpoza } from './konfiguracja.js';
import { cenaKlienta } from './dane.js';

/** Wariant „Na miejscu” (pełny) – każdy token poza trybem Grażynki. */
const pelny = () => !trybProsty();

// Kategorie widoczne w trybie prostym (w Subiekcie: RAPE, akcesoria, PŁYNY I ZIELARNIA)
export const KATEGORIE = [['Rapé', 'Rapé'], ['Akcesoria do rapé', 'Akcesoria'], ['Zielarnia i olejki', 'Płyny i zielarnia']];
const FORMY_PROSTE = [['Gotówka', '💵 Gotówka'], ['BLIK', '📱 BLIK na telefon'], ['Podzielona', '💵+📱 Część gotówką, reszta BLIK']];
const FORMY_PELNE = [['Gotówka', '💵 Gotówka'], ['BLIK', '📱 BLIK'], ['Karta', '💳 Karta'], ['Przelew', '🏦 Przelew / kod QR'], ['Podzielona', '💵+📱 Część gotówką, reszta BLIK']];
const formy = () => (pelny() ? FORMY_PELNE : FORMY_PROSTE);
/** Kategorie: u Grażynki 3, w wariancie pełnym wszystkie z katalogu. */
const kategorie = () => (pelny() ? dane.grupy.map(g => [g, g]) : KATEGORIE);
/** Stan u Grażynki (magazyn GR); gdy katalog nie ma jeszcze stanów per magazyn – null. */
export const stanU = w => (w.stanGr === undefined ? null : w.stanGr);
/** Stan na magazynie sprzedaży: GR u Grażynki, INC (Elsterska) w wariancie pełnym. */
const stanSprzedazy = w => (pelny() ? (w.stanInc === undefined ? null : w.stanInc) : stanU(w));
const KROKI = ['produkty', 'koszyk', 'platnosc', 'klient'];
const TYTULY = { produkty: 'Wybierz produkty', koszyk: 'Sprawdź ilości i ceny', platnosc: 'Jak klient płaci?', klient: 'Telefon klienta' };

// osobne szkice: Grażynka i „Na miejscu” (na jednym telefonie można przełączyć token)
const KLUCZ = 'or-stoisko-prosty-szkic';
const klucz = () => (pelny() ? KLUCZ + '-pelny' : KLUCZ);
const nowy = () => ({ krok: 'produkty', kategoria: kategorie()[0]?.[0] || KATEGORIE[0][0], szukaj: '', koszyk: [], forma: '', gotowkaTxt: '', zaplacone: false, telefon: '', nazwa: '', klientId: '', otwarty: '', numer: '', blad: '' });
const wczytajSzkic = k => { try { return { ...nowy(), ...JSON.parse(localStorage.getItem(k) || '{}'), blad: '' }; } catch { return nowy(); } };
let p = wczytajSzkic(klucz());
let kluczP = klucz();
const zachowaj = () => { try { localStorage.setItem(kluczP, JSON.stringify({ ...p, blad: '' })); } catch { /* bez znaczenia */ } };

/** Cena za sztukę: liczba albo rabat „10%” od ceny z cennika. */
const cenaPoz = x => {
  const t = String(x.cenaTxt ?? '').trim();
  const proc = /^-?\s*(\d+(?:[.,]\d+)?)\s*%$/.exec(t);
  if (proc) return Math.round((Number(x.cena_cennik) || 0) * (1 - liczba(proc[1]) / 100) * 100) / 100;
  const c = liczba(t); return isFinite(c) ? c : Number(x.cena_cennik) || 0;
};
const cenaPoprawna = x => { const t = String(x.cenaTxt ?? '').trim(); return /^-?\s*\d+(?:[.,]\d+)?\s*%$/.test(t) ? x.cena_cennik !== '' : isFinite(liczba(t)) && liczba(t) >= 0; };
const iloscPoz = x => { const n = liczba(x.iloscTxt); return isFinite(n) && n > 0 ? n : 0; };
const razem = () => Math.round(p.koszyk.reduce((s, x) => s + cenaPoz(x) * iloscPoz(x), 0) * 100) / 100;
const ileSztuk = () => p.koszyk.reduce((s, x) => s + iloscPoz(x), 0);
const gotowka = () => { const g = liczba(p.gotowkaTxt); return isFinite(g) ? Math.round(g * 100) / 100 : NaN; };
const resztaBlik = () => Math.round((razem() - (gotowka() || 0)) * 100) / 100;

function produktyKategorii() {
  const slowa = normalizuj(p.szukaj).split(/\s+/).filter(Boolean);
  return dane.produkty.filter(pr => kategorie().some(([k]) => k === pr.kategoria)
    && (slowa.length ? slowa.every(s => pr.szukaj.includes(s)) : pr.kategoria === p.kategoria))
    .slice(0, 80);
}

function wKoszyku(symbol) { return p.koszyk.find(x => x.symbol === symbol); }

// ───────────────────────── widoki kroków ─────────────────────────

function htmlKrokow() {
  const i = KROKI.indexOf(p.krok);
  return `<ol class="pr-kroki">${KROKI.map((k, j) => `<li class="${j < i ? 'zrobiony' : j === i ? 'teraz' : ''}">${j + 1}</li>`).join('')}</ol>
    <h1 class="pr-tytul">Krok ${i + 1} z ${KROKI.length}: ${esc(TYTULY[p.krok])}</h1>`;
}

/** Gramatura / rozmiar: dotknięcie dodaje 1 szt.; gdy jest w koszyku – obok „−”, żeby odjąć albo odznaczyć. */
function htmlWariantu(w) {
  const x = wKoszyku(w.symbol);
  const ile = x ? iloscPoz(x) : 0;
  const st = stanSprzedazy(w);
  const brak = st !== null ? st <= 0 : (w.stan !== null && w.stan <= 0);
  return `<div class="pr-wariant${ile ? ' wybrany' : ''}"${brak ? ' data-brak="1"' : ''}>
    <button type="button" class="pr-w-dodaj" data-akcja="dodaj" data-v="${esc(w.symbol)}">
      <b>${esc(w.wariant || 'Dodaj')}</b><span>${esc(kwotaTxt(w.cena))}</span>
      <small class="pr-w-stan">${st !== null ? (st > 0 ? `${pelny() ? 'INC' : 'masz'}: ${esc(liczbaNaTekst(st))} szt.` : (pelny() ? 'INC: brak' : 'u Ciebie: brak')) : (brak ? 'brak na stanie' : '')}</small>
    </button>
    ${ile ? `<div class="pr-w-ile">
      <button type="button" class="pr-w-minus" data-akcja="odejmij" data-v="${esc(w.symbol)}" aria-label="Odejmij jedną sztukę">${ile === 1 ? '✕' : '−'}</button>
      <span>w koszyku: <b>${esc(liczbaNaTekst(ile))}</b></span>
    </div>` : ''}
  </div>`;
}

export function htmlFiltrow(stan, kat = KATEGORIE) {
  return `<div class="pr-przyklejone">
    <div class="pr-kategorie">${kat.map(([k, e]) => `<button type="button" class="pr-kat" data-akcja="kategoria" data-v="${esc(k)}" aria-pressed="${!stan.szukaj && stan.kategoria === k}">${esc(e)}</button>`).join('')}</div>
    <label class="pr-szukaj"><span class="sr">Szukaj</span><input type="search" data-pole="szukaj" value="${esc(stan.szukaj)}" placeholder="🔍 Szukaj po nazwie" autocomplete="off"></label>
  </div>`;
}

function htmlProdukty() {
  const lista = produktyKategorii();
  return `
    ${htmlFiltrow(p, kategorie())}
    ${pelny() ? '<div class="przyciski pr-spoza"><button type="button" class="drugorzedny" data-akcja="spoza">+ Produkt spoza cennika</button></div>' : ''}
    <ul class="pr-produkty">${lista.map(pr => {
      const ile = pr.warianty.reduce((s, w) => s + (wKoszyku(w.symbol) ? iloscPoz(wKoszyku(w.symbol)) : 0), 0);
      const otwarty = p.otwarty === pr.klucz;
      return `<li class="pr-produkt${otwarty ? ' otwarty' : ''}">
        <button type="button" class="pr-kafel" data-akcja="otworz" data-v="${esc(pr.klucz)}">
          ${pr.zdjecie ? `<img src="${esc(pr.zdjecie)}" alt="" loading="lazy">` : '<span class="pr-bez-zdj">brak zdjęcia</span>'}
          <span class="pr-nazwa">${esc(pr.produkt)}</span>
          ${ile ? `<span class="pr-ile">w koszyku: ${esc(liczbaNaTekst(ile))}</span>` : ''}
        </button>
        ${otwarty ? `<div class="pr-warianty">${pr.warianty.map(htmlWariantu).join('')}</div>` : ''}
      </li>`;
    }).join('') || '<li class="pr-pusto">Nic nie znaleziono. Spróbuj inaczej wpisać nazwę.</li>'}</ul>`;
}

function htmlKoszyk() {
  if (!p.koszyk.length) return '<p class="pr-info">Koszyk jest pusty. Wróć i wybierz produkty.</p>';
  return `<ul class="pr-koszyk">${p.koszyk.map(x => `<li data-k="${esc(x.k)}">
      <div class="pr-k-nazwa">${esc(x.nazwa)}${x.symbol ? '' : `<small>spoza cennika · ${esc(grupaSpoza(x.spoza)?.nazwa || '')}${x.uwaga ? ' · ' + esc(x.uwaga) : ''}</small>`}</div>
      <div class="pr-k-ilosc">
        <button type="button" class="pr-okragly" data-akcja="minus" aria-label="Mniej">−</button>
        <span class="pr-liczba">${esc(liczbaNaTekst(iloscPoz(x)))}</span>
        <button type="button" class="pr-okragly" data-akcja="plus" aria-label="Więcej">+</button>
      </div>
      <label class="pr-k-cena"><span>Cena za sztukę (zł)${pelny() && x.symbol ? ' – albo rabat, np. 10%' : ''}</span>
        <input data-pole="cena" inputmode="decimal" value="${esc(x.cenaTxt)}" autocomplete="off"></label>
      <button type="button" class="pr-usun" data-akcja="usun">Usuń z koszyka</button>
    </li>`).join('')}</ul>
    <p class="pr-razem">Razem: <b>${esc(kwotaTxt(razem()))}</b></p>`;
}

function htmlPlatnosc() {
  const { platnosc } = ustawienia();
  const g = gotowka();
  return `<div class="pr-formy">${formy().map(([f, e]) => `<button type="button" class="pr-forma${f === 'Podzielona' ? ' pr-forma-mala' : ''}" data-akcja="forma" data-v="${esc(f)}" aria-pressed="${p.forma === f}">${esc(e)}</button>`).join('')}</div>
    ${p.forma === 'Podzielona' ? `<div class="pr-blik">
        <label class="pr-pole"><span>Ile klient daje gotówką? (zł)</span>
          <input data-pole="gotowka" inputmode="decimal" value="${esc(p.gotowkaTxt)}" placeholder="np. 50" autocomplete="off"></label>
        <p class="pr-reszta">Reszta BLIK-iem: <b id="pr-reszta">${esc(isFinite(g) && g > 0 && g < razem() ? kwotaTxt(resztaBlik()) : '—')}</b></p>
      </div>` : ''}
    ${p.forma === 'Karta' ? '<p class="pr-info">Klient płaci kartą w terminalu – zamówienie zapisze się jako zapłacone.</p>' : ''}
    ${p.forma === 'Przelew' ? `<div class="pr-blik">
        <p>Klient płaci przelewem – pokaż mu kod QR albo wyślij dane w SMS-ie.</p>
        <button type="button" class="pr-glowny" data-akcja="qr">📱 Pokaż kod QR do zapłaty</button>
        <label class="pr-przelacznik"><input type="checkbox" data-pole="zaplacone" ${p.zaplacone ? 'checked' : ''}> Klient pokazał, że zapłacił</label>
      </div>` : ''}
    ${p.forma === 'BLIK' || p.forma === 'Podzielona' ? `<div class="pr-blik">
        <p>Klient wysyła BLIK na numer:<br><b class="pr-duzy">${esc(platnosc.blik || '')}</b><br>Kwota: <b id="pr-kwota-blik">${esc(kwotaTxt(p.forma === 'Podzielona' ? (isFinite(g) && g > 0 && g < razem() ? resztaBlik() : 0) : razem()))}</b></p>
        ${pelny() ? '<button type="button" class="pr-drugi" data-akcja="qr">📱 Pokaż kod QR (BLIK, przelew)</button>' : ''}
        <label class="pr-przelacznik"><input type="checkbox" data-pole="zaplacone" ${p.zaplacone ? 'checked' : ''}> Klient pokazał, że zapłacił</label>
        <p class="pr-podp">Jeśli klient zapłaci później – zostaw puste. Dane do płatności pójdą w SMS-ie.</p>
      </div>` : ''}
    <p class="pr-razem">Do zapłaty: <b>${esc(kwotaTxt(razem()))}</b></p>`;
}

function htmlKlient() {
  return `<label class="pr-pole"><span>Telefon klienta</span>
      <input type="tel" data-pole="telefon" inputmode="tel" value="${esc(p.telefon)}" placeholder="np. 600 100 200" autocomplete="off"></label>
    <label class="pr-pole"><span>Imię i nazwisko (nie trzeba)</span>
      <input data-pole="nazwa" value="${esc(p.nazwa)}" autocomplete="off" placeholder="Zacznij pisać – podpowiem"></label>
    <div id="podp-kl">${p.klientId && klient(p.klientId) ? `<p class="pr-podp">✓ Stały klient: <b>${esc(klient(p.klientId).nazwa)}</b> <button type="button" class="link" data-akcja="inny-klient">zmień</button></p>` : ''}</div>
    <p class="pr-razem">Razem: <b>${esc(kwotaTxt(razem()))}</b> · ${esc(p.forma === 'Podzielona' ? `gotówka ${kwotaTxt(gotowka())} + BLIK ${kwotaTxt(resztaBlik())}` : (formy().find(f => f[0] === p.forma)?.[1] || '').replace(/^\S+\s/, '').toLowerCase())}</p>
    <button type="button" class="pr-glowny" data-akcja="zapisz" data-v="sms">✓ Zapisz i wyślij SMS</button>
    ${pelny() ? '<button type="button" class="pr-drugi pr-wa" data-akcja="zapisz" data-v="wa">Zapisz i wyślij WhatsApp</button>' : ''}
    <button type="button" class="pr-drugi" data-akcja="zapisz" data-v="">${pelny() ? 'Zapisz bez wiadomości' : 'Zapisz bez SMS-a'}</button>`;
}

function htmlGotowe() {
  const z = zamowienie(p.numer);
  return `<section class="ekran prosty-ekran">
    <div class="pr-gotowe">
      <div class="pr-ok">✓</div>
      <h1>Zapisano!</h1>
      <p>Zamówienie <b class="pr-duzy">${esc(p.numer)}</b></p>
      ${z ? `<p>Razem: <b>${esc(kwotaTxt(Number(z.suma_brutto) || 0))}</b></p>` : ''}
      ${z && telefonE164((dane.klienci.find(k => String(k.id) === String(z.klient_id)) || {}).telefon) ? '<button type="button" class="pr-drugi" data-akcja="sms-ponownie">Wyślij SMS jeszcze raz</button>' : ''}
      <button type="button" class="pr-glowny" data-akcja="nowa">+ Nowa sprzedaż</button>
      ${pelny() ? `<a class="przycisk drugorzedny" href="#zamowienie/${encodeURIComponent(p.numer)}">Otwórz zamówienie</a>` : ''}
    </div>
  </section>`;
}

/** Nagłówek „Na miejscu”: wydarzenie i magazyn (zmiana na ekranie „Nowe”). */
function htmlKontekstu() {
  if (!pelny()) return '';
  const u = ustawienia();
  return `<p class="pr-kontekst">🛍️ Na miejscu · INCO · Elsterska${u.wydarzenie ? ` · <b>${esc(u.wydarzenie)}</b>` : ' · bez wydarzenia'} <a href="#nowe">zmień</a>
    <a class="pr-glos-link" href="#glos">🎤 głosowo</a></p>`;
}

function render() {
  if (kluczP !== klucz()) { kluczP = klucz(); p = wczytajSzkic(kluczP); }
  if (!kategorie().some(([k]) => k === p.kategoria)) p.kategoria = kategorie()[0]?.[0] || p.kategoria;
  if (p.numer) { $('#widok').innerHTML = htmlGotowe(); return; }
  const tresc = { produkty: htmlProdukty, koszyk: htmlKoszyk, platnosc: htmlPlatnosc, klient: htmlKlient }[p.krok]();
  const i = KROKI.indexOf(p.krok);
  const dalej = p.krok === 'klient' ? '' : `<button type="button" class="pr-dalej" data-akcja="dalej">${p.krok === 'produkty' ? `Dalej → (${esc(liczbaNaTekst(ileSztuk()))} szt. · ${esc(kwotaTxt(razem()))})` : 'Dalej →'}</button>`;
  $('#widok').innerHTML = `<section class="ekran prosty-ekran${pelny() ? ' pr-pelny' : ''}">
    ${htmlKontekstu()}
    ${htmlKrokow()}
    <div class="pr-blad" id="pr-blad" role="alert" ${p.blad ? '' : 'hidden'}>${esc(p.blad)}</div>
    <div id="pr-tresc">${tresc}</div>
    <div class="pr-dol">
      ${i > 0 ? '<button type="button" class="pr-wstecz" data-akcja="wstecz">← Wstecz</button>' : (p.koszyk.length ? '<button type="button" class="pr-wstecz" data-akcja="od-nowa">Wyczyść</button>' : '<span></span>')}
      ${dalej}
    </div>
  </section>`;
}

function blad(tekst) {
  p.blad = tekst;
  const el = $('#pr-blad');
  if (el) { el.textContent = tekst; el.hidden = !tekst; if (tekst) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}

function sprawdzKrok() {
  if (p.krok === 'produkty' && !p.koszyk.length) return 'Najpierw wybierz produkt: dotknij zdjęcia, a potem gramatury lub rozmiaru.';
  if (p.krok === 'koszyk') {
    for (const x of p.koszyk) {
      if (!(iloscPoz(x) > 0)) return `Sprawdź ilość: ${x.nazwa}.`;
      if (!cenaPoprawna(x)) return `Cena „${x.nazwa}” jest nieprawidłowa – wpisz liczbę, np. 70 albo 70,50${pelny() ? ', albo rabat, np. 10%' : ''}.`;
    }
  }
  if (p.krok === 'platnosc' && !p.forma) return pelny() ? 'Wybierz, jak klient płaci.' : 'Wybierz, jak klient płaci: Gotówka, BLIK albo część gotówką i reszta BLIK-iem.';
  if (p.krok === 'platnosc' && p.forma === 'Podzielona') {
    const g = gotowka();
    if (!String(p.gotowkaTxt).trim()) return 'Wpisz, ile klient daje gotówką – resztę zapłaci BLIK-iem.';
    if (!isFinite(g) || g <= 0) return 'Kwota gotówki jest nieprawidłowa – wpisz liczbę, np. 50 albo 50,50.';
    if (g >= razem()) return `Gotówka (${kwotaTxt(g)}) musi być mniejsza niż razem (${kwotaTxt(razem())}). Jeśli klient płaci całość gotówką – wybierz „Gotówka”.`;
  }
  return '';
}

// ───────────────────────── zapis ─────────────────────────

async function zapisz(kanal, przycisk) {
  const tel = telefonE164(p.telefon);
  if (kanal && !p.telefon.trim()) return blad(`Wpisz telefon klienta – bez niego nie wyślemy ${kanal === 'wa' ? 'WhatsAppa' : 'SMS-a'}. Możesz też dotknąć „${pelny() ? 'Zapisz bez wiadomości' : 'Zapisz bez SMS-a'}”.`);
  if (p.telefon.trim() && !tel) return blad('Numer telefonu wygląda na błędny. Wpisz 9 cyfr, np. 600 100 200 (zagraniczny z kierunkowym, np. +44…).');
  blad('');
  przycisk.disabled = true;
  przycisk.textContent = 'Zapisuję…';
  try {
    const numer = await zapiszProste({ koszyk: koszykDoZapisu(), platnosci: platnosciDoZapisu(), telefon: p.telefon, nazwa: p.nazwa, magazyn: pelny() ? 'INC' : 'GR', klientId: p.klientId || '' });
    p = { ...nowy(), numer };
    zachowaj();
    if (kanal) wyslijSms(numer, kanal);
    render();
  } catch (err) {
    console.error(err);
    blad('Nie udało się zapisać: ' + (err?.message || err) + '. Nic nie zginęło – spróbuj jeszcze raz za chwilę. Jeśli się powtarza, zrób zrzut ekranu i wyślij Dariusowi.');
    przycisk.disabled = false;
    przycisk.textContent = kanal === 'wa' ? 'Zapisz i wyślij WhatsApp' : kanal ? '✓ Zapisz i wyślij SMS' : (pelny() ? 'Zapisz bez wiadomości' : 'Zapisz bez SMS-a');
  }
}

const koszykDoZapisu = () => p.koszyk.map(({ symbol, nazwa, grupa, jm, cena_cennik, iloscTxt, cenaTxt, spoza, uwaga }) =>
  ({ symbol, nazwa, grupa, jm, cena_cennik, iloscTxt, cenaTxt, ...(symbol ? {} : { spoza, uwaga: uwaga || '' }) }));
function platnosciDoZapisu() {
  if (p.forma === 'Podzielona') return [{ forma: 'Gotówka', kwotaTxt: liczbaNaTekst(gotowka()), zaplacone: true }, { forma: 'BLIK', kwotaTxt: '', zaplacone: p.zaplacone }];
  return [{ forma: p.forma, kwotaTxt: '', zaplacone: p.forma === 'Gotówka' || p.forma === 'Karta' || p.zaplacone }];
}

/** Po zapisie z ekranu głosowego: ekran „Zapisano!” w „Na miejscu” (+ SMS / WhatsApp). */
export function poZapisieGlosowym(numer, kanal) {
  kluczP = KLUCZ + '-pelny';
  p = { ...nowy(), numer };
  zachowaj();
  if (kanal) wyslijSms(numer, kanal);
  if (location.hash !== '#miejsce') location.hash = '#miejsce'; else render();
}

/** „Popraw w zwykłych krokach”: koszyk, płatność i klient z głosówki → „Na miejscu”, krok „Sprawdź ilości i ceny”. */
export function zGlosu({ koszyk, forma, gotowkaTxt, zaplacone, telefon, nazwa, klientId }) {
  kluczP = KLUCZ + '-pelny';
  p = { ...nowy(), koszyk: koszyk.map(x => ({ k: uuid(), ...x })), forma: forma || '', gotowkaTxt: gotowkaTxt || '', zaplacone: Boolean(zaplacone),
    telefon: telefon || '', nazwa: nazwa || '', klientId: klientId || '', krok: 'koszyk' };
  zachowaj();
  location.hash = '#miejsce';
}

/** Szkic „Na miejscu” dla ekranu „Nowe” (ile w koszyku). */
export function szkicMiejsca() {
  try {
    const z = JSON.parse(localStorage.getItem(KLUCZ + '-pelny') || 'null');
    if (!z || !Array.isArray(z.koszyk) || !z.koszyk.length || z.numer) return null;
    return { sztuk: z.koszyk.reduce((s, x) => s + iloscPoz(x), 0), razem: Math.round(z.koszyk.reduce((s, x) => s + cenaPoz(x) * iloscPoz(x), 0) * 100) / 100 };
  } catch { return null; }
}

/** Pozycja spoza cennika (tylko INCO – kartoteki zbiorcze w Subiekcie). */
let ostatniaGrupa = '';
async function dodajSpoza(w = {}) {
  const g = w.spoza ?? ostatniaGrupa;
  const html = `<div class="spoza-okno">
    <label class="pole"><span class="etykieta">Grupa w Subiekcie</span>
      <select name="spoza">${g ? '' : '<option value="">– wybierz –</option>'}${GRUPY_SPOZA.map(x => `<option value="${x.k}"${x.k === g ? ' selected' : ''}>${esc(x.k + ' ' + x.nazwa)}</option>`).join('')}</select></label>
    <label class="pole"><span class="etykieta">Nazwa produktu</span><input name="nazwa" value="${esc(w.nazwa || '')}" autocomplete="off" placeholder="np. Kolczyki z piór"></label>
    <div class="spoza-rzad">
      <label class="pole"><span class="etykieta">Cena szt. (zł)</span><input name="cena" inputmode="decimal" value="${esc(w.cena || '')}" autocomplete="off" placeholder="0,00"></label>
      <label class="pole"><span class="etykieta">Ilość</span><input name="ilosc" inputmode="decimal" value="${esc(w.ilosc || '1')}" autocomplete="off"></label>
    </div>
    <label class="pole"><span class="etykieta">Uwaga (opcjonalnie)</span><input name="uwaga" value="${esc(w.uwaga || '')}" autocomplete="off" placeholder="np. kolor, rozmiar"></label>
    ${w.blad ? `<p class="komunikat blad">${esc(w.blad)}</p>` : ''}
  </div>`;
  const ok = await okno('Produkt spoza cennika', html, [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Dodaj', wartosc: true, klasa: 'glowny' }]);
  const f = $('#okno form');
  const v = n => String(f?.elements[n]?.value || '').trim();
  const d = { spoza: v('spoza'), nazwa: v('nazwa'), cena: v('cena'), ilosc: v('ilosc') || '1', uwaga: v('uwaga') };
  if (!ok) return;
  const c = liczba(d.cena), n = liczba(d.ilosc);
  const bl = !d.spoza ? 'Wybierz grupę.' : !d.nazwa ? 'Wpisz nazwę produktu.' : !(isFinite(c) && c >= 0 && d.cena) ? 'Wpisz cenę.' : !(n > 0) ? 'Sprawdź ilość.' : '';
  if (bl) { await dodajSpoza({ ...d, blad: bl }); return; }
  ostatniaGrupa = d.spoza;
  p.koszyk.push({ k: uuid(), symbol: '', spoza: d.spoza, nazwa: d.nazwa, grupa: grupaSpoza(d.spoza)?.nazwa || '', jm: 'szt.', cena_cennik: '',
    iloscTxt: liczbaNaTekst(n), cenaTxt: liczbaNaTekst(c), uwaga: d.uwaga });
  toast(`Dodano: ${d.nazwa}`, 'ok', 1800);
  zachowaj();
  bezSkoku(render);
}

/** Stały klient wybrany w „Na miejscu”: ceny z cennika zamieniają się na ceny klienta (poziomy, grupa, rabat, ceny specjalne). */
function cenyKlienta(k) {
  let zmienione = 0;
  p.koszyk.forEach(x => {
    if (!x.symbol || x.cena_cennik === '' || String(x.cenaTxt).trim() !== liczbaNaTekst(Number(x.cena_cennik))) return;
    const c = cenaKlienta(k, x.symbol, Number(x.cena_cennik));
    if (Math.abs(c - Number(x.cena_cennik)) >= 0.005) { x.cenaTxt = liczbaNaTekst(c); zmienione++; }
  });
  if (zmienione) toast(`Ceny klienta: zmieniono ${zmienione} ${zmienione === 1 ? 'pozycję' : 'pozycje'} – razem ${kwotaTxt(razem())}.`, 'ok', 5000);
}

function wyslijSms(numer, kanal = 'sms') {
  const z = zamowienie(numer);
  const k = z && dane.klienci.find(x => String(x.id) === String(z.klient_id));
  if (!z || !k?.telefon) { toast(`Brak telefonu klienta – ${kanal === 'wa' ? 'WhatsApp' : 'SMS'} nie został otwarty.`, 'blad', 6000); return; }
  const tresc = trescWiadomosci(z, pozycjeZamowienia(numer));
  otworzLink(kanal === 'wa' ? linkWhatsApp(k.telefon, tresc) : linkSms(k.telefon, tresc));
}

// ───────────────────────── zdarzenia ─────────────────────────

async function klik(e) {
  const b = e.target.closest('[data-akcja]');
  if (!b) return;
  const { akcja, v } = b.dataset;
  if (akcja === 'kategoria') { p.kategoria = v; p.szukaj = ''; p.otwarty = ''; }
  else if (akcja === 'otworz') p.otwarty = p.otwarty === v ? '' : v;
  else if (akcja === 'dodaj') {
    const w = dane.cennik.find(c => c.symbol === v);
    if (!w) return;
    const jest = wKoszyku(v);
    if (jest) jest.iloscTxt = liczbaNaTekst(iloscPoz(jest) + 1);
    else p.koszyk.push({ k: uuid(), symbol: w.symbol, nazwa: w.nazwa, grupa: w.kategoria, jm: w.jm || 'szt.', cena_cennik: w.cena, iloscTxt: '1', cenaTxt: liczbaNaTekst(w.cena) });
    toast(`Dodano: ${w.nazwa}`, 'ok', 1800);
    blad('');
  } else if (akcja === 'odejmij') {
    const x = wKoszyku(v);
    if (!x) return;
    const n = iloscPoz(x) - 1;
    if (n <= 0) { p.koszyk = p.koszyk.filter(y => y !== x); toast(`Usunięto z koszyka: ${x.nazwa}`, '', 1800); }
    else x.iloscTxt = liczbaNaTekst(n);
  } else if (akcja === 'plus' || akcja === 'minus' || akcja === 'usun') {
    const x = p.koszyk.find(y => y.k === b.closest('[data-k]').dataset.k);
    if (!x) return;
    if (akcja === 'usun') p.koszyk = p.koszyk.filter(y => y !== x);
    else {
      const n = iloscPoz(x) + (akcja === 'plus' ? 1 : -1);
      if (n <= 0) p.koszyk = p.koszyk.filter(y => y !== x);
      else x.iloscTxt = liczbaNaTekst(n);
    }
  } else if (akcja === 'forma') { p.forma = v; p.zaplacone = false; if (v !== 'Podzielona') p.gotowkaTxt = ''; blad(''); }
  else if (akcja === 'dalej') {
    const bl = sprawdzKrok();
    if (bl) { blad(bl); return; }
    p.blad = '';
    p.krok = KROKI[KROKI.indexOf(p.krok) + 1];
    window.scrollTo(0, 0);
  } else if (akcja === 'wstecz') { p.blad = ''; p.krok = KROKI[Math.max(0, KROKI.indexOf(p.krok) - 1)]; window.scrollTo(0, 0); }
  else if (akcja === 'od-nowa') {
    const tak = await okno('Wyczyścić koszyk?', '<p>Wybrane produkty zostaną usunięte.</p>', [{ etykieta: 'Nie', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Tak, wyczyść', wartosc: true }]);
    if (!tak) return;
    p = nowy();
  } else if (akcja === 'zapisz') { await zapisz(v, b); return; }
  else if (akcja === 'spoza') { await dodajSpoza(); return; }
  else if (akcja === 'qr') { await qrProste({ koszyk: koszykDoZapisu(), platnosci: platnosciDoZapisu(), klientId: p.klientId || '', magazyn: 'INC' }); return; }
  else if (akcja === 'nowa') { p = nowy(); window.scrollTo(0, 0); }
  else if (akcja === 'wybierz-klienta') {
    const k = klient(b.dataset.id);
    if (!k) return;
    p.klientId = String(k.id); p.nazwa = k.nazwa || ''; if (k.telefon) p.telefon = k.telefon;
    if (pelny()) cenyKlienta(k);
  } else if (akcja === 'inny-klient') { p.klientId = ''; p.nazwa = ''; p.telefon = ''; }
  else if (akcja === 'sms-ponownie') { wyslijSms(p.numer); return; }
  else return;
  zachowaj();
  bezSkoku(render);
}

function wejscie(e) {
  const pole = e.target.dataset.pole;
  if (!pole) return;
  if (pole === 'szukaj') { p.szukaj = e.target.value; p.otwarty = ''; $('.pr-produkty').outerHTML = htmlProdukty().match(/<ul class="pr-produkty">[\s\S]*<\/ul>/)[0];
    document.querySelectorAll('.pr-kat').forEach(k => k.setAttribute('aria-pressed', String(!p.szukaj && k.dataset.v === p.kategoria))); }
  else if (pole === 'cena') { const x = p.koszyk.find(y => y.k === e.target.closest('[data-k]').dataset.k); if (x) x.cenaTxt = e.target.value; const r = $('.pr-razem b'); if (r) r.textContent = kwotaTxt(razem()); }
  else if (pole === 'gotowka') {
    p.gotowkaTxt = e.target.value;
    const g = gotowka(); const ok = isFinite(g) && g > 0 && g < razem();
    const r = $('#pr-reszta'); if (r) r.textContent = ok ? kwotaTxt(resztaBlik()) : '—';
    const kb = $('#pr-kwota-blik'); if (kb) kb.textContent = kwotaTxt(ok ? resztaBlik() : 0);
    if (ok && p.blad) blad('');
  }
  else if (pole === 'telefon' || pole === 'nazwa') {
    p[pole] = e.target.value;
    const k = p.klientId && klient(p.klientId);
    if (k && (pole === 'nazwa' ? kluczNazwy(k.nazwa) !== kluczNazwy(p.nazwa) : telefonE164(k.telefon) !== telefonE164(p.telefon))) p.klientId = '';
    const pp = $('#podp-kl');
    if (pp && !p.klientId) pp.innerHTML = htmlPodpowiedzi(e.target.value, pelny() ? {} : { filtr: jejKlient });
  }
  else if (pole === 'zaplacone') p.zaplacone = e.target.checked;
  zachowaj();
}

export const ekran = { render, klik, wejscie, zmiana: wejscie };
