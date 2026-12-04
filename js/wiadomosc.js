// Treść podsumowania dla klienta oraz linki otwierające SMS i WhatsApp z gotową wiadomością.
// Wiadomość wysyła sprzedawca z telefonu – SMS działa także bez internetu (przez sieć komórkową).

import { ustawienia } from './api.js';
import { PLATNE_POZNIEJ, czyTransport, linkSledzeniaPrzewoznika, MIEDZYNARODOWY, czyInPost, linkRevolut, ZAPLATA_STALE } from './konfiguracja.js';
import { kwotaTxt, iloscTxt, num } from './util.js';
import { telefonE164, krotkiNumer, kwotyPodmiotow, doZaplatyPodmiotow, kontoOfi } from './dane.js';

export const linkSledzenia = (nr, przewoznik = 'InPost') => linkSledzeniaPrzewoznika(przewoznik, nr);

const MAKS_POZYCJI = 8;

/** Strona „Dane do płatności” z przyciskami „Kopiuj” (numer zamówienia, kwota, konto, BLIK). Dane są w części po „#”,
 *  więc nie trafiają do żadnego serwera; strona działa bez logowania i bez internetu po stronie Stoiska. */
const STRONA_PLATNOSCI = 'https://oneriver-stoisko.github.io/zaplata.html';
export function linkPlatnosci(zam, kwota, eur, en, krotki = false, kontoInne = null) {
  // kontoInne – np. konto firmowe dla produktów OFI: tylko przelew (bez BLIK-a i Revoluta, które idą na prywatne konto)
  const platnosc = kontoInne ? { odbiorca: kontoInne.odbiorca, konto: kontoInne.konto, adres: kontoInne.adres } : ustawienia().platnosc;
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
  return jezykZamowienia(zam) === 'en' ? `ONE RIVER – order ${krotkiNumer(zam.id)}` : `ONE RIVER – zamówienie ${krotkiNumer(zam.id)}`;
}

/** Paczkomat: sam kod (WAW123M); adres kuriera – w całości. */
const adresKrotko = zam => {
  const a = String(zam.adres_dostawy || '').replace(/\s*\n\s*/g, ', ');
  const m = /^([A-Z]{2,3}[A-Z0-9]{2,9})(,|$)/.exec(a);
  return m ? m[1] : a;
};

/**
 * Wiadomość do klienta – tylko to, co potrzebne: krótki numer, produkty, dostawa, razem, jak zapłacić.
 * Przy płatności w EUR ceny podajemy łącznie w euro. en = po angielsku (klienci zagraniczni).
 */
function tresc(zam, pozycje, en) {
  const { platnosc } = ustawienia();
  const eur = zam.waluta === 'EUR';
  const nr = krotkiNumer(zam.id);
  const T = en
    ? { zam: 'order', wiecej: n => `…and ${n} more`, gratis: 'free', odbiorca: 'postage paid on delivery', razem: 'Total', wycena: 'Shipping quoted individually – paying for the order means you accept it.',
        sledz: 'Tracking', zaplacono: 'Paid – thank you!', pobranie: k => `Cash on delivery: ${k} – pay the courier when you receive the parcel.`,
        doZaplaty: (k, w) => `To pay: ${k}${w ? ' by bank transfer (EUR)' : ''} – transfer title: ${nr}`, odb: 'Recipient', adr: 'Address', konto: 'Account', blik: 'BLIK (Polish mobile payment)',
        kopiuj: 'Copy the details', dzieki: 'Thank you! oneriver.pl' }
    : { zam: 'zamówienie', wiecej: n => `…i jeszcze ${n} poz.`, gratis: 'gratis', odbiorca: 'przesyłkę opłacasz przy odbiorze', razem: 'Razem', wycena: 'Koszt wysyłki wyceniony indywidualnie – opłacenie zamówienia oznacza akceptację.',
        sledz: 'Śledzenie', zaplacono: 'Zapłacono – dziękujemy!', pobranie: k => `Za pobraniem: ${k} – płacisz przy odbiorze.`,
        doZaplaty: (k, w) => `Do zapłaty: ${k}${w ? ' (przelew w euro)' : ''} – w tytule: ${nr}`, odb: 'Odbiorca', adr: 'Adres', konto: 'Konto', blik: 'BLIK na telefon',
        kopiuj: 'Dane do skopiowania', dzieki: 'Dziękujemy! oneriver.pl' };
  const linie = [`ONE RIVER – ${T.zam} ${nr}`, ''];
  const prod = produkty(pozycje);
  prod.slice(0, MAKS_POZYCJI).forEach(p => {
    const ilosc = num(p.ilosc);
    linie.push(eur ? `${p.nazwa}${ilosc === 1 ? '' : ' × ' + iloscTxt(ilosc)}` : `${p.nazwa}: ${ilosc === 1 ? '' : iloscTxt(ilosc) + ' × '}${kwotaTxt(num(p.cena))}`);
  });
  if (prod.length > MAKS_POZYCJI) linie.push(T.wiecej(prod.length - MAKS_POZYCJI));
  if (zam.dostawa) {
    const koszt = num(zam.koszt_dostawy);
    const nazwa = en ? (!zam.przewoznik && zam.zrodlo === 'formularz' ? zam.dostawa
      : zam.przewoznik === MIEDZYNARODOWY || czyInPost(zam.przewoznik) ? zam.przewoznik || 'InPost' : zam.dostawa) : zam.dostawa;
    const kosztTxt = zam.oplaca_odbiorca === 'tak' ? T.odbiorca : !koszt ? T.gratis
      : eur ? (num(zam.kurs) > 0 ? euroTxt(Math.max(1, Math.round(koszt / num(zam.kurs))), en) : '') : kwotaTxt(koszt);
    const adres = adresKrotko(zam);
    linie.push(`${nazwa}${kosztTxt ? ': ' + kosztTxt : ''}${adres ? ` (${adres})` : ''}`);
  }
  linie.push(`${T.razem}: ${eur ? euroTxt(zam.suma_eur, en) : kwotaTxt(num(zam.suma_brutto))}`);
  if (zam.koszt_do_ustalenia === 'ustalono') linie.push(T.wycena);
  if (zam.nr_przesylki) {
    const link = linkSledzenia(zam.nr_przesylki, zam.przewoznik || 'InPost');
    linie.push(`${T.sledz}: ${link || zam.nr_przesylki}`);
  }

  const pl = platnosciZamowienia(zam);
  const pobranie = pl.filter(p => !p.zaplacone && p.forma === 'Pobranie').reduce((a, p) => a + p.kwota, 0);
  const doZaplaty = pl.filter(p => !p.zaplacone && p.forma !== 'Pobranie').reduce((a, p) => a + p.kwota, 0);
  linie.push('');
  if (pobranie > 0.005) linie.push(T.pobranie(kwotaTxt(Math.round(pobranie * 100) / 100)));
  if (doZaplaty <= 0.005 && pobranie <= 0.005) linie.push(T.zaplacono);
  else if (doZaplaty > 0.005 && eur) {
    linie.push(T.doZaplaty(euroTxt(zam.suma_eur, en), true));
    if (platnosc.odbiorcaEur || platnosc.odbiorca) linie.push(`${T.odb}: ${platnosc.odbiorcaEur || platnosc.odbiorca}`);
    if (platnosc.adres) linie.push(`${T.adr}: ${platnosc.adres}${en ? ', Poland' : ''}`);
    if (platnosc.kontoEur) linie.push(`IBAN: ${platnosc.kontoEur}`);
    if (platnosc.swift) linie.push(`BIC/SWIFT: ${platnosc.swift}`);
    linie.push(`${T.kopiuj}: ${linkPlatnosci(zam, zam.suma_eur, true, en)}`);
  } else if (doZaplaty > 0.005 && przelewyOfi(zam, pozycje, doZaplaty)) {
    // produkty INCO i OFI: część OFI przelewem na konto firmowe, część INCO jak zwykle (BLIK, konto, Revolut)
    const { dz, ofi } = przelewyOfi(zam, pozycje, doZaplaty);
    const dwa = dz.INCO > 0.004;
    linie.push(T.doZaplaty(kwotaTxt(Math.round(doZaplaty * 100) / 100), false));
    if (dwa) {
      linie.push(en ? 'Please make two transfers:' : 'Prosimy o dwa przelewy:');
      linie.push(`1) ${kwotaTxt(dz.INCO)} – ${T.konto}: ${platnosc.konto} (${platnosc.odbiorca})`);
      if (platnosc.blik) linie.push(`   ${en ? 'or' : 'albo'} ${T.blik}: ${platnosc.blik}`);
      linie.push(`2) ${kwotaTxt(dz.OFI)} – ${T.konto}: ${ofi.konto} (${ofi.odbiorca})`);
      linie.push(`${T.kopiuj}: 1) ${linkPlatnosci(zam, dz.INCO, false, en, true)}`);
      linie.push(`2) ${linkPlatnosci(zam, dz.OFI, false, en, true, ofi)}`);
    } else {
      linie.push(`${T.konto}: ${ofi.konto} (${ofi.odbiorca})`);
      linie.push(`${T.kopiuj}: ${linkPlatnosci(zam, dz.OFI, false, en, true, ofi)}`);
    }
  } else if (doZaplaty > 0.005) {
    linie.push(T.doZaplaty(kwotaTxt(Math.round(doZaplaty * 100) / 100), false));
    if (platnosc.blik) linie.push(`${T.blik}: ${platnosc.blik}`);
    if (platnosc.konto) linie.push(`${T.konto}: ${platnosc.konto} (${platnosc.odbiorca})`);
    if (linkRevolut(platnosc.revolut)) linie.push(`Revolut: ${linkRevolut(platnosc.revolut).replace('https://', '')}`);
    linie.push(`${T.kopiuj}: ${linkPlatnosci(zam, doZaplaty, false, en, true)}`);
  }
  linie.push('', T.dzieki);
  return linie.join('\n');
}

/** Zamówienie w zł z produktami OFI i ustawionym kontem firmowym → { dz: kwoty do zapłaty INCO/OFI, ofi: konto } albo null. */
function przelewyOfi(zam, pozycje, doZaplaty) {
  if (zam.waluta === 'EUR') return null;
  const ofi = kontoOfi();
  if (!ofi) return null;
  const dz = doZaplatyPodmiotow(kwotyPodmiotow(pozycje, zam.podmiot, zam.koszt_dostawy), doZaplaty);
  return dz.OFI > 0.004 ? { dz, ofi } : null;
}

export function trescWiadomosci(zam, pozycje) {
  return tresc(zam, pozycje, jezykZamowienia(zam) === 'en');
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
