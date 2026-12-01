// Treść podsumowania dla klienta oraz linki otwierające SMS i WhatsApp z gotową wiadomością.
// Wiadomość wysyła sprzedawca z telefonu – SMS działa także bez internetu (przez sieć komórkową).

import { ustawienia } from './api.js';
import { PLATNE_POZNIEJ, czyTransport, linkSledzeniaPrzewoznika, MIEDZYNARODOWY, czyInPost, linkRevolut, ZAPLATA_STALE } from './konfiguracja.js';
import { kwotaTxt, iloscTxt, num } from './util.js';
import { telefonE164, klient, krotkiNumer } from './dane.js';

export const linkSledzenia = (nr, przewoznik = 'InPost') => linkSledzeniaPrzewoznika(przewoznik, nr);

const MAKS_POZYCJI = 8;

/** Strona „Dane do płatności” z przyciskami „Kopiuj” (numer zamówienia, kwota, konto, BLIK). Dane są w części po „#”,
 *  więc nie trafiają do żadnego serwera; strona działa bez logowania i bez internetu po stronie Stoiska. */
const STRONA_PLATNOSCI = 'https://oneriver-stoisko.github.io/zaplata.html';
export function linkPlatnosci(zam, kwota, eur, en, krotki = false) {
  const { platnosc } = ustawienia();
  const q = new URLSearchParams();
  q.set('n', zam.id);
  const k = Math.round(num(kwota) * 100) / 100;
  if (k > 0) q.set('k', eur && Number.isInteger(k) ? String(k) : k.toFixed(2));
  if (eur) {
    q.set('w', 'EUR');
    if (platnosc.odbiorcaEur || platnosc.odbiorca) q.set('o', platnosc.odbiorcaEur || platnosc.odbiorca);
    if (platnosc.kontoEur) q.set('a', String(platnosc.kontoEur).replace(/\s+/g, ''));
    if (platnosc.swift) q.set('s', String(platnosc.swift).trim());
    if (platnosc.adres) q.set('ad', platnosc.adres);
  } else {
    if (platnosc.konto) { q.set('o', platnosc.odbiorca || ''); q.set('a', String(platnosc.konto).replace(/\s+/g, '')); if (platnosc.adres) q.set('ad', platnosc.adres); }
    if (platnosc.blik) q.set('b', String(platnosc.blik).replace(/\D/g, ''));
    if (linkRevolut(platnosc.revolut)) q.set('r', linkRevolut(platnosc.revolut).replace('https://revolut.me/', ''));
    if (krotki) {   // do kodu QR: pomijamy dane zgodne z tymi wpisanymi w stronę płatności
      Object.entries(ZAPLATA_STALE).forEach(([k, v]) => { if (q.get(k) === v) q.delete(k); else if (!q.has(k)) q.set(k, ''); });
      q.set('d', '1');
    }
  }
  if (en) q.set('j', 'en');
  return `${STRONA_PLATNOSCI}#${q.toString()}`;
}
const produkty = pozycje => pozycje.filter(p => !czyTransport(p.symbol));

/** Płatności zamówienia: z kolumny „platnosci” (JSON), a dla starszych zamówień – z formy płatności i statusu. */
export function platnosciZamowienia(zam) {
  try {
    const l = JSON.parse(zam.platnosci || '[]');
    if (Array.isArray(l) && l.length) return l.map(p => ({ forma: p.forma, kwota: num(p.kwota), zaplacone: Boolean(p.zaplacone) }));
  } catch { /* starsze */ }
  return [{ forma: zam.forma_platnosci || 'Przelew', kwota: num(zam.suma_brutto), zaplacone: zam.status === 'opłacone' || !PLATNE_POZNIEJ.has(zam.forma_platnosci) }];
}
const doZaplatyPrzed = pl => pl.filter(p => !p.zaplacone).reduce((a, p) => a + p.kwota, 0);
const wDopelniaczu = f => ({ Gotówka: 'gotówką', Karta: 'kartą', BLIK: 'BLIK-iem', Przelew: 'przelewem', Pobranie: 'za pobraniem' }[f] || String(f || '').toLowerCase());

/** Język wiadomości: zapisany przy zamówieniu, a gdy go brak – angielski dla InPost International i płatności w EUR. */
export const jezykZamowienia = zam => zam.jezyk === 'en' || zam.jezyk === 'pl' ? zam.jezyk
  : (zam.waluta === 'EUR' || zam.przewoznik === MIEDZYNARODOWY ? 'en' : 'pl');

/** Kwota w euro: „€ 125” albo „€ 125.50”. */
export const euroTxt = (k, en = true) => {
  const n = Math.round(num(k) * 100) / 100;
  const t = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return en ? `€${t}` : `${t.replace('.', ',')} €`;
};

export function tematWiadomosci(zam) {
  return jezykZamowienia(zam) === 'en' ? `ONE RIVER – order ${zam.id}` : `ONE RIVER – zamówienie ${zam.id}`;
}

/** Wiadomość po angielsku (klienci zagraniczni). Przy płatności w EUR ceny podajemy łącznie w euro. */
function trescEN(zam, pozycje) {
  const { platnosc } = ustawienia();
  const eur = zam.waluta === 'EUR';
  const linie = [`ONE RIVER – order ${zam.id}`, ''];
  const prod = produkty(pozycje);
  prod.slice(0, MAKS_POZYCJI).forEach(p => {
    const ilosc = num(p.ilosc);
    linie.push(eur ? `${p.nazwa}${ilosc === 1 ? '' : ' × ' + iloscTxt(ilosc)}` : `${p.nazwa}: ${ilosc === 1 ? '' : iloscTxt(ilosc) + ' × '}${kwotaTxt(num(p.cena))}`);
  });
  if (prod.length > MAKS_POZYCJI) linie.push(`…and ${prod.length - MAKS_POZYCJI} more`);
  if (zam.dostawa) {
    const koszt = num(zam.koszt_dostawy);
    // zamówienie z formularza bez przewoźnika (np. wysyłka wyceniona indywidualnie) – nazwa metody z formularza
    const nazwa = !zam.przewoznik && zam.zrodlo === 'formularz' ? zam.dostawa
      : zam.przewoznik === MIEDZYNARODOWY || czyInPost(zam.przewoznik) ? zam.przewoznik || 'InPost' : zam.dostawa;
    const kosztEur = eur && koszt && num(zam.kurs) > 0 ? ': €' + Math.max(1, Math.round(koszt / num(zam.kurs))) : '';
    linie.push(zam.oplaca_odbiorca === 'tak' ? `Shipping – ${nazwa}: postage paid on delivery`
      : eur ? `Shipping – ${nazwa}${koszt ? kosztEur : ': free'}` : `Shipping – ${nazwa}: ${koszt ? kwotaTxt(koszt) : 'free'}`);
    if (zam.adres_dostawy) linie.push(`${/paczkomat/i.test(zam.dostawa) ? 'Parcel locker / pickup point' : 'Address'}: ${String(zam.adres_dostawy).replace(/\s*\n\s*/g, ', ')}`);
    if (zam.koszt_do_ustalenia === 'ustalono') linie.push('We have quoted the shipping individually. If you accept the cost, please pay for the order – that is your confirmation. If not, just reply to this message.');
    if (zam.nr_przesylki) {
      const link = linkSledzenia(zam.nr_przesylki, zam.przewoznik || 'InPost');
      linie.push(`Tracking number: ${zam.nr_przesylki}`);
      if (link) linie.push(`Track your parcel: ${link}`);
      if (czyInPost(zam.przewoznik) && /@/.test(klient(zam.klient_id)?.email || '')) linie.push('We will email you when the parcel has been sent.');
    }
  }
  linie.push(`Total: ${eur ? euroTxt(zam.suma_eur) : kwotaTxt(num(zam.suma_brutto))}`, '');

  const pl = platnosciZamowienia(zam);
  const pobranie = pl.filter(p => !p.zaplacone && p.forma === 'Pobranie').reduce((a, p) => a + p.kwota, 0);
  const doZaplaty = pl.filter(p => !p.zaplacone && p.forma !== 'Pobranie').reduce((a, p) => a + p.kwota, 0);
  if (pobranie > 0.005) linie.push(`Cash on delivery: ${kwotaTxt(Math.round(pobranie * 100) / 100)} – please pay the courier when you receive the parcel${zam.oplaca_odbiorca === 'tak' ? ', plus the postage' : ''}.`);
  if (doZaplaty <= 0.005 && pobranie <= 0.005) linie.push('Paid – thank you!');
  else if (doZaplaty <= 0.005) { /* tylko pobranie */ }
  else if (eur) {
    linie.push(`To pay: ${euroTxt(zam.suma_eur)} by bank transfer (EUR)`);
    if (platnosc.odbiorcaEur || platnosc.odbiorca) linie.push(`Recipient: ${platnosc.odbiorcaEur || platnosc.odbiorca}`);
    if (platnosc.adres) linie.push(`Recipient address: ${platnosc.adres}, Poland`);
    if (platnosc.kontoEur) linie.push(`IBAN: ${platnosc.kontoEur}`);
    if (platnosc.swift) linie.push(`BIC/SWIFT: ${platnosc.swift}`);
    linie.push('Please put the order number in the transfer title:', zam.id, '', 'Copy the order number and payment details with one tap:', linkPlatnosci(zam, zam.suma_eur, true, true));
  } else {
    linie.push(`To pay: ${kwotaTxt(Math.round(doZaplaty * 100) / 100)}`);
    if (platnosc.konto) linie.push(`• bank transfer: ${platnosc.odbiorca}${platnosc.adres ? ', ' + platnosc.adres : ''}, account ${platnosc.konto}`);
    if (platnosc.blik) linie.push(`• BLIK (Polish mobile payment) to: ${platnosc.blik}`);
    if (linkRevolut(platnosc.revolut)) linie.push(`• Revolut: ${linkRevolut(platnosc.revolut)}`);
    linie.push('Please put the order number in the transfer title:', zam.id, '', 'Copy the order number and payment details with one tap:', linkPlatnosci(zam, doZaplaty, false, true));
  }
  linie.push('', 'Thank you! oneriver.pl');
  return linie.join('\n');
}

export function trescWiadomosci(zam, pozycje) {
  if (jezykZamowienia(zam) === 'en') return trescEN(zam, pozycje);
  const { platnosc } = ustawienia();
  const eur = zam.waluta === 'EUR';
  const linie = [`ONE RIVER – zamówienie ${zam.id}`, ''];
  const prod = produkty(pozycje);
  prod.slice(0, MAKS_POZYCJI).forEach(p => {
    const ilosc = num(p.ilosc);
    linie.push(eur ? `${p.nazwa}${ilosc === 1 ? '' : ' × ' + iloscTxt(ilosc)}` : `${p.nazwa}: ${ilosc === 1 ? '' : iloscTxt(ilosc) + ' × '}${kwotaTxt(num(p.cena))}`);
  });
  if (prod.length > MAKS_POZYCJI) linie.push(`…i jeszcze ${prod.length - MAKS_POZYCJI} poz.`);
  if (zam.dostawa) {
    const koszt = num(zam.koszt_dostawy);
    linie.push(zam.oplaca_odbiorca === 'tak' ? `Dostawa – ${zam.dostawa}: koszt przesyłki płacisz przy odbiorze`
      : eur ? `Dostawa – ${zam.dostawa}${koszt ? '' : ': gratis'}` : `Dostawa – ${zam.dostawa}: ${koszt ? kwotaTxt(koszt) : 'gratis'}`);
    if (zam.adres_dostawy) linie.push(`${/paczkomat/i.test(zam.dostawa) ? 'Paczkomat' : 'Adres'}: ${String(zam.adres_dostawy).replace(/\s*\n\s*/g, ', ')}`);
    if (zam.koszt_do_ustalenia === 'ustalono') linie.push('Koszt wysyłki wyceniliśmy indywidualnie. Jeśli go akceptujesz, opłać zamówienie – to będzie potwierdzenie. Jeśli nie, odpisz na tę wiadomość.');
    if (zam.nr_przesylki) {
      const przew = zam.przewoznik || 'InPost';
      const link = linkSledzenia(zam.nr_przesylki, przew);
      linie.push(`Nr przesyłki${przew === 'Inny' ? '' : ' ' + przew}: ${zam.nr_przesylki}`);
      if (link) linie.push(`Śledzenie: ${link}`);
      if (czyInPost(przew) && /@/.test(klient(zam.klient_id)?.email || '')) linie.push('Gdy paczka zostanie nadana w paczkomacie, wyślemy Ci e-mail.');
    }
  }
  linie.push(`Razem: ${eur ? euroTxt(zam.suma_eur, false) : kwotaTxt(num(zam.suma_brutto))}`, '');

  const pl = platnosciZamowienia(zam);
  const zaplacone = pl.filter(p => p.zaplacone && p.kwota > 0);
  const pobranie = pl.filter(p => !p.zaplacone && p.forma === 'Pobranie').reduce((a, p) => a + p.kwota, 0);
  const doZaplaty = pl.filter(p => !p.zaplacone && p.forma !== 'Pobranie').reduce((a, p) => a + p.kwota, 0);
  if (pobranie > 0.005) linie.push(`Płatność przy odbiorze (za pobraniem): ${kwotaTxt(Math.round(pobranie * 100) / 100)}${zam.oplaca_odbiorca === 'tak' ? ' + koszt przesyłki' : ''} – płacisz kurierowi lub listonoszowi.`);
  if (zaplacone.length && !eur) linie.push(`Zapłacono: ${zaplacone.map(p => `${kwotaTxt(p.kwota)} ${wDopelniaczu(p.forma)}`).join(', ')}.`);
  if (eur && doZaplatyPrzed(pl) <= 0.005) linie.push('Zapłacono – dziękujemy!');
  if (doZaplaty > 0.005 && eur) {
    linie.push(`Do zapłaty: ${euroTxt(zam.suma_eur, false)} – przelew w euro`);
    if (platnosc.odbiorcaEur || platnosc.odbiorca) linie.push(`Odbiorca: ${platnosc.odbiorcaEur || platnosc.odbiorca}`);
    if (platnosc.adres) linie.push(`Adres odbiorcy: ${platnosc.adres}`);
    if (platnosc.kontoEur) linie.push(`IBAN: ${platnosc.kontoEur}`);
    if (platnosc.swift) linie.push(`BIC/SWIFT: ${platnosc.swift}`);
    linie.push('Prosimy wpisać w tytule przelewu numer zamówienia:', zam.id, '', 'Numer zamówienia i dane do przelewu skopiujesz jednym dotknięciem:', linkPlatnosci(zam, zam.suma_eur, true, false));
  } else if (doZaplaty > 0.005) {
    linie.push(`Do zapłaty: ${kwotaTxt(Math.round(doZaplaty * 100) / 100)}`);
    if (platnosc.konto) linie.push(`• przelew: ${platnosc.odbiorca}${platnosc.adres ? ', ' + platnosc.adres : ''}, nr konta ${platnosc.konto}`);
    if (platnosc.blik) linie.push(`• BLIK na telefon: ${platnosc.blik}`);
    if (linkRevolut(platnosc.revolut)) linie.push(`• Revolut: ${linkRevolut(platnosc.revolut)}`);
    linie.push('Prosimy wpisać w tytule przelewu numer zamówienia:', zam.id + (krotkiNumer(zam.id) !== String(zam.id) ? ` (wystarczy samo ${krotkiNumer(zam.id)})` : ''), '', 'Numer zamówienia i dane do płatności skopiujesz jednym dotknięciem:', linkPlatnosci(zam, doZaplaty, false, false));
  }
  linie.push('', 'Dziękujemy! oneriver.pl');
  return linie.join('\n');
}

const ios = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const mobilne = () => ios() || /Android/i.test(navigator.userAgent);

/** sms: – iOS przyjmuje treść po „&body=”, Android po „?body=”. */
export function linkSms(telefon, tresc) {
  const nr = telefonE164(telefon);
  return `sms:${nr}${ios() ? '&' : '?'}body=${encodeURIComponent(tresc)}`;
}

/** Na telefonie i tablecie otwiera aplikację WhatsApp bezpośrednio (działa też bez internetu – wiadomość czeka w WhatsAppie). */
export function linkWhatsApp(telefon, tresc) {
  const cyfry = telefonE164(telefon).replace('+', '');
  return mobilne()
    ? `whatsapp://send?phone=${cyfry}&text=${encodeURIComponent(tresc)}`
    : `https://wa.me/${cyfry}?text=${encodeURIComponent(tresc)}`;
}

/** Wiadomość dla osoby wysyłającej (grupa ZAMÓWIENIA na Messengerze albo WhatsApp). */
export function trescDlaWysylki(zam, pozycje, klient) {
  const linie = [`Zamówienie ${zam.id} – do wysyłki`, `Klient: ${klient?.nazwa || '—'}`, 'Produkty:'];
  produkty(pozycje).forEach(p => linie.push(`• ${p.nazwa}${num(p.ilosc) === 1 ? '' : ' × ' + iloscTxt(num(p.ilosc))}`));
  if (zam.kod_nadania) linie.push(`Kod nadania: ${zam.kod_nadania}`);
  if (zam.realizuje) linie.push(`Wysyła: ${zam.realizuje}`);
  if (zam.uwagi) linie.push(`Uwagi: ${zam.uwagi}`);
  return linie.join('\n');
}

/** E-mail: otwiera aplikację pocztową w telefonie z gotowym tematem i treścią (wysyłasz ze swojej skrzynki). */
export const linkEmail = (adres, temat, tresc) =>
  `mailto:${encodeURIComponent(String(adres || '').trim()).replace(/%40/g, '@')}?subject=${encodeURIComponent(temat)}&body=${encodeURIComponent(tresc)}`;

/** WhatsApp bez numeru – otwiera wybór czatu (np. grupy) z gotową wiadomością. */
export const linkWhatsAppDoGrupy = tresc => `https://wa.me/?text=${encodeURIComponent(tresc)}`;

/** Otwiera link przez kliknięcie w niewidoczny odnośnik – działa z aplikacjami SMS i WhatsApp na telefonach. */
export function otworzLink(href) {
  const a = document.createElement('a');
  a.href = href;
  if (href.startsWith('http')) { a.target = '_blank'; a.rel = 'noopener'; }
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
