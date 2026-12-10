// Ekran zamówienia: podsumowanie, wysyłka SMS / WhatsApp (także ponowna), zmiana statusu i numer paragonu z Subiekta.
// Zamówienie z formularza klienta (status „nowe”) najpierw się sprawdza: ceny po rabacie, ilości, koszt dostawy,
// forma płatności – i dopiero „Potwierdź” wysyła klientowi podsumowanie z danymi do płatności.

import { $, $$, esc, kwotaTxt, iloscTxt, num, zaokr, liczba, liczbaNaTekst, dataKrotko, toast, okno } from './util.js';
import { dane, wczytaj, zamowienie, pozycjeZamowienia, klient, telefonE164, telefonCzytelny, opisCenKlienta, kwotyPodmiotow, kwotyPodmiotowZamowienia } from './dane.js';
import { STATUSY, PLATNE_POZNIEJ, FORMY, ETYKIETY_STATUSOW, OSOBY_WYSYLKI, czyTransport, czyInPost, magazynZam, ZNACZKI_MAGAZYNOW } from './konfiguracja.js';
import { eksportujEpp } from './eksport-epp.js';
import { eksportKuriera } from './kurier-csv.js';
import { ustawienia, wywolaj } from './api.js';
import { trescWiadomosci, trescDlaWysylki, linkSms, linkWhatsApp, linkWhatsAppDoGrupy, otworzLink, platnosciZamowienia, linkSledzenia,
  linkEmail, tematWiadomosci, jezykZamowienia, euroTxt } from './wiadomosc.js';
import { dataLok } from './util.js';
import * as sync from './sync.js';

let biezace = null;   // id zamówienia na ekranie
let tresc = '';        // treść wiadomości (sprzedawca może ją poprawić przed wysłaniem)
let autoKanal = '';
let edycja = null;     // { pozycje: Map(id → { cenaTxt, iloscTxt }), kosztTxt, forma } – dla zamówień „nowe”
let zapisuje = false;

const klasaStatusu = st => ({ [STATUSY.nowe]: 'nowe', [STATUSY.czeka]: 'czeka', [STATUSY.oplacone]: 'oplacone', [STATUSY.anulowane]: 'anulowane' }[st] || '');
export const etykietaStatusu = st => ETYKIETY_STATUSOW[st] || st || '';

// ───────────────────────── sprawdzanie zamówienia z formularza ─────────────────────────

function zacznijEdycje(z, poz) {
  edycja = { id: z.id, pozycje: new Map(poz.map(p => [p.id, { cenaTxt: '', iloscTxt: liczbaNaTekst(num(p.ilosc)) }])), kosztTxt: '', forma: z.forma_platnosci || 'Przelew' };
}
const cenaEd = p => { const t = String(edycja.pozycje.get(p.id)?.cenaTxt || '').trim(); return t ? zaokr(liczba(t)) : num(p.cena); };
const iloscEd = p => liczba(edycja.pozycje.get(p.id)?.iloscTxt ?? p.ilosc);
const wartoscEd = p => zaokr(cenaEd(p) * iloscEd(p));
const kosztEd = z => { const t = String(edycja.kosztTxt || '').trim(); return t ? zaokr(liczba(t)) : num(z.koszt_dostawy); };
const sumaProdEd = poz => zaokr(poz.reduce((a, p) => a + (isFinite(wartoscEd(p)) ? wartoscEd(p) : 0), 0));

function htmlEdycji(z, poz, tel, mail) {
  return `<article class="panel do-potwierdzenia">
      <h2>Sprawdź zamówienie z formularza</h2>
      <p class="podpowiedz">Klient widział ceny ${esc(opisCenKlienta(klient(z.klient_id)) || 'detaliczne')}. Możesz wpisać cenę po rabacie, zmienić ilość i koszt dostawy.</p>
      <ul class="pozycje">${poz.map(p => `<li data-poz="${esc(p.id)}">
        <div class="poz-gora"><span class="poz-nazwa">${esc(p.nazwa)}<small>${esc(p.symbol)} · cennik ${esc(kwotaTxt(num(p.cena_cennik)))}${num(p.cena) !== num(p.cena_cennik) ? ' · klient ' + esc(kwotaTxt(num(p.cena))) : ''}</small></span></div>
        <div class="poz-dol">
          <label class="cena ilosc-ed"><span>Ilość</span><input data-ed="ilosc" inputmode="decimal" value="${esc(edycja.pozycje.get(p.id).iloscTxt)}"></label>
          <label class="cena"><span>Cena szt. (po rabacie)</span><input data-ed="cena" inputmode="decimal" autocomplete="off" value="${esc(edycja.pozycje.get(p.id).cenaTxt)}" placeholder="${esc(liczbaNaTekst(num(p.cena)))}"></label>
          <b class="poz-wartosc">${esc(kwotaTxt(wartoscEd(p)))}</b>
        </div></li>`).join('')}</ul>
      ${z.kraj && z.kraj !== 'PL' || (z.jezyk_formularza && z.jezyk_formularza !== 'pl') || z.waluta === 'EUR' ? `<p class="pasek-info">🌍 Klient zagraniczny${z.kraj && z.kraj !== 'PL' ? ` · kraj: ${esc(z.kraj)}` : ''}${z.jezyk_formularza ? ` · formularz: ${esc(String(z.jezyk_formularza).toUpperCase())}` : ''}${z.waluta === 'EUR' ? ` · płaci w euro (${esc(String(z.suma_eur))} € wg formularza)` : ''}. Wiadomość pójdzie po angielsku.</p>` : ''}
      ${z.koszt_do_ustalenia === 'tak' && !z.dostawa_id ? `<p class="pasek-info">📦 Klient nie miał metody dostawy do swojego kraju – wyceń wysyłkę na adres: <b>${esc(z.adres_dostawy || '')}</b>${z.uwagi_kuriera ? ` (${esc(z.uwagi_kuriera)})` : ''}. Wpisz koszt i potwierdź – klient dostanie wiadomość z kosztem dostawy i kwotą do zapłaty.</p>` : ''}
      ${z.dostawa ? `<label class="pole"><span class="etykieta">Koszt dostawy – ${esc(z.dostawa)}${z.koszt_do_ustalenia === 'tak' ? ' <b class="do-ustalenia">– DO USTALENIA, wpisz kwotę</b>' : ''}</span>
        <input data-ed="koszt" inputmode="decimal" value="${esc(edycja.kosztTxt)}" placeholder="${esc(z.koszt_do_ustalenia === 'tak' ? 'np. 18,99' : liczbaNaTekst(num(z.koszt_dostawy)))}"></label>` : ''}
      <span class="etykieta">Płatność</span>
      <div class="chipy formy">${FORMY.filter(([w]) => PLATNE_POZNIEJ.has(w)).map(([w, e]) => `<button type="button" class="chip" data-akcja="forma-ed" data-forma="${esc(w)}" aria-pressed="${edycja.forma === w}">${esc(e)}</button>`).join('')}</div>
      <div class="suma"><span>Razem</span><b id="suma-ed">${esc(kwotaTxt(zaokr(sumaProdEd(poz) + kosztEd(z))))}</b></div>
      <div class="zatwierdz">
        <button type="button" class="glowny" data-akcja="potwierdz" data-kanal="sms" ${tel ? '' : 'disabled'}>Potwierdź i wyślij SMS</button>
        <button type="button" class="whatsapp" data-akcja="potwierdz" data-kanal="wa" ${tel ? '' : 'disabled'}>Potwierdź i wyślij WhatsApp</button>
        <button type="button" class="drugorzedny" data-akcja="potwierdz" data-kanal="email" ${mail ? '' : 'disabled'}>Potwierdź i wyślij e-mail</button>
        <button type="button" class="link" data-akcja="potwierdz" data-kanal="">Potwierdź bez wiadomości</button>
        <button type="button" class="link" data-akcja="anuluj">Odrzuć zamówienie</button>
      </div>
    </article>`;
}

async function potwierdz(kanal, przycisk) {
  if (zapisuje) return;
  const z = zamowienie(biezace);
  const poz = pozycjeZamowienia(z.id);
  for (const p of poz) {
    if (!(iloscEd(p) > 0)) return toast(`Sprawdź ilość: ${p.nazwa}.`, 'blad', 5000);
    if (!isFinite(cenaEd(p)) || cenaEd(p) < 0) return toast(`Sprawdź cenę: ${p.nazwa}.`, 'blad', 5000);
  }
  if (!isFinite(kosztEd(z)) || kosztEd(z) < 0) return toast('Sprawdź koszt dostawy.', 'blad', 5000);
  if (z.koszt_do_ustalenia === 'tak' && !String(edycja.kosztTxt || '').trim()) {
    toast('Wpisz koszt dostawy – klient wybrał opcję „do ustalenia” (0, jeśli gratis).', 'blad', 6000);
    $('[data-ed="koszt"]')?.focus();
    return;
  }
  zapisuje = true;
  przycisk.disabled = true;
  try {
    const u = ustawienia();
    const pozycje = poz.map(p => ({
      ...p, ilosc: iloscEd(p), cena: cenaEd(p), wartosc: wartoscEd(p),
      cena_reczna: p.cena_cennik === '' || Math.abs(num(p.cena_cennik) - cenaEd(p)) >= 0.005,
    }));
    const wartosc = sumaProdEd(poz);
    const koszt = kosztEd(z);
    // zamówienie w euro: po zmianie cen lub kosztu dostawy suma w euro liczona od nowa (pełne euro, kurs z formularza)
    const zmienione = Math.abs(zaokr(wartosc + koszt) - num(z.suma_brutto)) >= 0.005;
    const eur = z.waluta === 'EUR' && num(z.kurs) > 0 && zmienione ? { suma_eur: Math.round(num(z.suma_eur) + (zaokr(wartosc + koszt) - num(z.suma_brutto)) / num(z.kurs)) } : {};
    await sync.zapisz([
      { karta: 'ZAMOWIENIA_POZ', wiersze: pozycje },
      { karta: 'ZAMOWIENIA', wiersze: [{
        ...z, status: STATUSY.czeka, forma_platnosci: edycja.forma, wartosc_produktow: wartosc, koszt_dostawy: koszt,
        suma_brutto: zaokr(wartosc + koszt), podmiot: z.podmiot || u.podmiot, magazyn: z.magazyn || u.magazyn, ...eur,
        ...(() => { const k = kwotyPodmiotow(pozycje, z.podmiot || u.podmiot, koszt); return { suma_inco: k.INCO, suma_ofi: k.OFI }; })(),
        koszt_do_ustalenia: z.koszt_do_ustalenia === 'tak' ? 'ustalono' : (z.koszt_do_ustalenia || ''),
      }] },
    ]);
    await wczytaj();
    edycja = null;
    biezace = null;   // treść wiadomości z nowymi cenami
    toast(`Potwierdzono zamówienie ${z.id}.`, 'ok');
    render(z.id + (kanal ? '/' + kanal : ''));
  } catch (err) {
    toast('Nie udało się zapisać: ' + err.message, 'blad', 7000);
  } finally {
    zapisuje = false;
    przycisk.disabled = false;
  }
}

// ───────────────────────── widok ─────────────────────────

function render(arg) {
  const [id, kanal] = String(arg || '').split('/');
  const z = zamowienie(id);
  if (!z) {
    $('#widok').innerHTML = `<section class="ekran"><h1>Nie ma takiego zamówienia</h1><p><a href="#lista">Wróć do listy</a></p></section>`;
    return;
  }
  const poz = pozycjeZamowienia(z.id);
  if (biezace !== z.id) { biezace = z.id; tresc = trescWiadomosci(z, poz); }
  const nowe = z.status === STATUSY.nowe;
  if (nowe && edycja?.id !== z.id) zacznijEdycje(z, poz);
  const k = klient(z.klient_id);
  const tel = telefonE164(k?.telefon);
  const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(k?.email || '').trim()) ? String(k.email).trim() : '';
  const czeka = sync.stanSynchronizacji().oczekujaceKlucze?.has('ZAMOWIENIA|' + z.id);
  const anulowane = z.status === STATUSY.anulowane;

  $('#widok').innerHTML = `
  <section class="ekran zamowienie">
    <header class="naglowek-zam">
      <div><span class="etykieta">Zamówienie${z.zrodlo === 'formularz' ? ' z formularza' : ''}</span><h1 class="numer">${esc(z.id)}</h1></div>
      <span class="mag-znacznik mag-${magazynZam(z)}" title="Magazyn – do tego magazynu trafi paragon w Subiekcie">${esc(ZNACZKI_MAGAZYNOW[magazynZam(z)])}</span>
      <span class="status ${klasaStatusu(z.status)}">${esc(etykietaStatusu(z.status))}</span>
    </header>
    ${czeka ? '<p class="pasek-info">Zapisane na tym urządzeniu – wyśle się do arkusza, gdy będzie internet.</p>' : ''}

    <div class="uklad-zam">
      <div>
        ${nowe ? htmlEdycji(z, poz, tel, mail) : `<article class="panel">
          <h2>Wiadomość do klienta</h2>
          ${tel || mail ? `<p class="podpowiedz">Do: <b>${esc(k.nazwa || '')}</b> ${esc([tel ? telefonCzytelny(tel) : '', mail].filter(Boolean).join(' · '))}</p>` : '<p class="podpowiedz blad">To zamówienie nie ma telefonu ani e-maila klienta.</p>'}
          <div class="chipy male jezyk">${[['pl', 'po polsku'], ['en', 'po angielsku']].map(([w, e]) => `<button type="button" class="chip" data-akcja="jezyk" data-v="${w}" aria-pressed="${jezykZamowienia(z) === w}" ${anulowane ? 'disabled' : ''}>${e}</button>`).join('')}</div>
          <label class="pole"><span class="sr">Treść wiadomości</span>
            <textarea id="tresc" rows="15" ${anulowane ? 'disabled' : ''}>${esc(tresc)}</textarea></label>
          <div class="zatwierdz">
            <button type="button" class="glowny" data-akcja="sms" ${tel && !anulowane ? '' : 'disabled'}>Wyślij SMS</button>
            <button type="button" class="whatsapp" data-akcja="wa" ${tel && !anulowane ? '' : 'disabled'}>Wyślij WhatsApp</button>
            <button type="button" class="drugorzedny" data-akcja="email" ${mail && !anulowane ? '' : 'disabled'}>Wyślij e-mail${mail ? '' : ' (brak adresu)'}</button>
            <button type="button" class="link" data-akcja="kopiuj">Kopiuj treść</button>
            <button type="button" class="link" data-akcja="od-nowa">Przywróć treść</button>
          </div>
        </article>`}
        ${!nowe && z.dostawa && !anulowane ? `<article class="panel do-grupy"><h2>Do grupy ZAMÓWIENIA</h2>${htmlWysylki(z)}</article>` : ''}
      </div>

      <div>
        ${nowe ? '' : `<article class="panel">
          <h2>Pozycje</h2>
          <table class="tabela"><tbody>${poz.filter(p => !czyTransport(p.symbol)).map(p => `<tr>
              <td>${esc(p.nazwa)}${p.symbol ? `<small>${esc(p.symbol)}</small>` : ''}</td>
              <td class="liczba">${esc(iloscTxt(num(p.ilosc)))} × ${esc(kwotaTxt(num(p.cena)))}${String(p.cena_reczna) === 'true' && p.cena_cennik !== '' ? `<small>cennik ${esc(kwotaTxt(num(p.cena_cennik)))}</small>` : ''}</td>
              <td class="liczba"><b>${esc(kwotaTxt(num(p.wartosc)))}</b></td></tr>`).join('')}
              ${z.dostawa ? `<tr><td>Dostawa<small>${esc(z.dostawa)}</small></td><td></td><td class="liczba"><b>${esc(kwotaTxt(num(z.koszt_dostawy)))}</b></td></tr>` : ''}</tbody>
            <tfoot><tr><td colspan="2">Razem</td><td class="liczba"><b>${esc(kwotaTxt(num(z.suma_brutto)))}</b></td></tr>
              ${z.waluta === 'EUR' ? `<tr><td colspan="2">Do zapłaty w euro<small>${z.kurs ? 'kurs NBP ' + esc(String(z.kurs).replace('.', ',')) : ''}</small></td><td class="liczba"><b>${esc(euroTxt(z.suma_eur, false))}</b></td></tr>` : ''}</tfoot></table>
        </article>`}

        <article class="panel">
          <h2>Szczegóły</h2>
          <dl class="info">
            <div><dt>Data</dt><dd>${esc(dataKrotko(z.data))}</dd></div>
            <div><dt>Klient</dt><dd>${k ? `<a href="#klient/${encodeURIComponent(k.id)}">${esc([k.nazwa, telefonCzytelny(k.telefon), k.email].filter(Boolean).join(' · '))}</a>` : '—'}</dd></div>
            <div><dt>Płatność</dt><dd>${platnosciZamowienia(z).map(p => `${esc(p.forma)} ${esc(kwotaTxt(p.kwota))} – ${p.zaplacone ? 'zapłacone' : '<b>czeka</b>'}`).join('<br>')}</dd></div>
            ${z.dostawa ? `<div><dt>Dostawa</dt><dd>${esc(z.dostawa)}${z.punkt_odbioru ? '<br>punkt odbioru: <b>' + esc(z.punkt_odbioru) + '</b>' : ''}${z.adres_dostawy ? '<br>' + esc(z.adres_dostawy) : ''}${z.uwagi_kuriera ? `<br><small>uwagi dla kuriera: ${esc(z.uwagi_kuriera)}</small>` : ''}${z.nr_przesylki ? `<br><small>nr przesyłki ${esc(z.nr_przesylki)}</small>` : ''}${z.wyslano ? `<br><small>wysłano ${esc(z.wyslano)}${z.realizuje ? ' (' + esc(z.realizuje) + ')' : ''}</small>` : ''}${z.zdjecie_wysylki ? ` · <a href="${esc(z.zdjecie_wysylki)}" target="_blank" rel="noopener">zdjęcie paczki</a>` : ''}</dd></div>` : ''}
          </dl>
          ${z.dostawa && !anulowane && !z.nr_przesylki && czyInPost(z.przewoznik) ? htmlInpost(z, k) : ''}
          ${z.nr_przesylki && !anulowane ? htmlPrzesylki(z) : ''}
          <dl class="info">
            <div><dt>Wydarzenie</dt><dd>${esc([z.wydarzenie || 'bez wydarzenia', z.magazyn].filter(Boolean).join(' · '))}
              <button type="button" class="link" data-akcja="zmien-wydarzenie">${z.wydarzenie ? 'zmień / usuń' : 'przypisz'}</button></dd></div>
            <div><dt>Podmiot</dt><dd>${(() => { const k = kwotyPodmiotowZamowienia(z); return k.INCO > 0 && k.OFI > 0 ? `INCO ${esc(kwotaTxt(k.INCO))} · OFI ${esc(kwotaTxt(k.OFI))}` : (k.OFI > 0 ? 'OFI' : 'INCO'); })()}${z.epp_ofi ? ` <small>(OFI w Subiekcie: ${z.epp_ofi === 'RW' ? 'RW – uszkodzenie' : 'paragon'})</small>` : ''}</dd></div>
            ${z.uwagi ? `<div><dt>Uwagi</dt><dd>${esc(z.uwagi)}</dd></div>` : ''}
          </dl>
          ${nowe ? '' : `<form data-forma="paragon" class="z-przyciskiem">
            <label class="pole"><span class="etykieta">Numer paragonu w Subiekcie</span>
              <span class="z-przyciskiem"><input name="nr" value="${esc(z.nr_dok_sgt || '')}" placeholder="np. PA 123/11/2026" autocomplete="off">
              <button type="submit" class="drugorzedny">Zapisz</button></span></label>
          </form>
          ${!anulowane ? `<p class="podpowiedz">${z.epp_eksport ? `Plik EPP pobrany ${esc(dataKrotko(String(z.epp_eksport).slice(0, 10)))}.` : 'Paragon do Subiekta: pobierz plik EPP i wczytaj go w Subiekcie (Operacje → Odbierz z… → Plik EDI++).'}
            <button type="button" class="link" data-akcja="epp">${z.epp_eksport ? 'Pobierz ponownie' : 'Pobierz plik EPP'}</button></p>` : ''}
          ${!anulowane && z.typ === 'wysylka' ? '<p class="podpowiedz">📦 Zamówienie kuriera: <button type="button" class="link" data-akcja="kurier-csv">Pobierz CSV dla BL Paczki</button></p>' : ''}
          <div class="przyciski">
            ${!anulowane ? `<a class="przycisk" href="#edytuj/${encodeURIComponent(z.id)}">Edytuj zamówienie</a>` : ''}
            ${z.status === STATUSY.czeka ? '<button type="button" data-akcja="oplacone">Oznacz jako opłacone</button>' : ''}
            ${!anulowane ? '<button type="button" class="drugorzedny" data-akcja="anuluj">Anuluj zamówienie</button>' : '<button type="button" class="drugorzedny" data-akcja="przywroc">Przywróć zamówienie</button>'}
          </div>`}
        </article>
        <p><a class="przycisk szeroki" href="#nowe">Nowe zamówienie</a></p>
      </div>
    </div>
  </section>`;

  // Po zatwierdzeniu wiadomość otwiera się sama; gdy przeglądarka to zablokuje, zostaje przycisk.
  if (kanal && autoKanal !== z.id + kanal && (kanal === 'email' ? mail : tel) && !anulowane && !nowe) {
    autoKanal = z.id + kanal;
    history.replaceState(null, '', '#zamowienie/' + encodeURIComponent(z.id));
    otworz(kanal, tel);
  }
}

/** Dane do nadania paczki w aplikacji InPost Mobile – każde pole osobno do skopiowania. */
/** Status przesyłki z monitoringu InPost (API v10 sprawdza co 30 minut) i e-maile wysłane klientowi. */
function htmlPrzesylki(z) {
  const maile = [['mail_nadana', 'nadana'], ['mail_przypomnienie', 'przypomnienie o odbiorze'], ['mail_odebrana', 'podziękowanie']]
    .filter(([c]) => z[c]).map(([c, e]) => `${e} (${esc(String(z[c]).slice(5, 16))})`);
  return `<div class="przesylka-status">
      <div><span class="etykieta">Przesyłka</span>
        <b>${esc(z.status_przesylki_opis || (z.status_przesylki ? z.status_przesylki : (z.przewoznik && z.przewoznik !== 'InPost' ? z.przewoznik + ' – status sprawdzisz w linku' : 'jeszcze nie sprawdzono')))}</b>
        ${z.status_przesylki_czas ? `<small>${esc(z.status_przesylki_czas)}</small>` : ''}</div>
      ${maile.length ? `<p class="podpowiedz">E-maile do klienta: ${maile.join(', ')}</p>` : ''}
      <div class="przyciski">
        <a class="przycisk drugorzedny maly" href="${esc(linkSledzenia(z.nr_przesylki, z.przewoznik || 'InPost'))}" target="_blank" rel="noopener">Śledź przesyłkę</a>
        ${z.przesylka_koniec || (z.przewoznik && z.przewoznik !== 'InPost') ? '' : '<button type="button" class="drugorzedny maly" data-akcja="sprawdz-przesylke">Sprawdź status teraz</button>'}
      </div>
    </div>`;
}

function htmlInpost(z, k) {
  const tel = telefonE164(k?.telefon);
  const pola = [
    ['Odbiorca', k?.nazwa || ''],
    ['Telefon', tel.startsWith('+48') ? tel.slice(3) : tel],
    ...(tel && !tel.startsWith('+48') ? [['Prefiks', tel.match(/^\+\d{1,3}/)?.[0] || '']] : []),
    ['E-mail', k?.email || ''],
    [/paczkomat/i.test(z.dostawa) ? 'Paczkomat' : 'Adres', z.adres_dostawy || ''],
  ].filter(([, v]) => v);
  return `<div class="inpost"><span class="etykieta">Nadanie w InPost Mobile – dotknij, żeby skopiować</span>
    <div class="kopiuj-pola">${pola.map(([n, v]) => `<button type="button" class="drugorzedny" data-akcja="kopiuj-pole" data-tekst="${esc(v)}"><small>${esc(n)}</small>${esc(v)}</button>`).join('')}</div></div>`;
}

/** Kod nadania z InPost Mobile, osoba wysyłająca i przekazanie zamówienia do grupy ZAMÓWIENIA. */
function htmlWysylki(z) {
  return `<form data-forma="wysylka" class="wysylka">
      <label class="pole"><span class="etykieta">Kod nadania z InPost</span>
        <input name="kod" value="${esc(z.kod_nadania || '')}" autocomplete="off" inputmode="text" placeholder="wklej kod z aplikacji InPost"></label>
      <span class="etykieta">Kto wysyła</span>
      <div class="chipy">${OSOBY_WYSYLKI.map(o => `<label class="chip-radio"><input type="radio" name="kto" value="${esc(o)}" ${z.realizuje === o ? 'checked' : ''}><span>${esc(o)}</span></label>`).join('')}</div>
      <div class="przyciski">
        <button type="submit" data-kanal="udostepnij">Zapisz i wyślij na Messenger</button>
        <button type="submit" data-kanal="wa-grupa" class="whatsapp">Zapisz i wyślij na WhatsApp</button>
      </div>
      ${z.nadano ? `<p class="podpowiedz">Przekazano do wysyłki: ${esc(z.realizuje || '')}, ${esc(dataKrotko(z.nadano))}.</p>` : ''}
    </form>`;
}

async function przekazWysylke(form, kanal) {
  const z = zamowienie(biezace);
  const kod = form.elements.kod.value.trim();
  const kto = form.querySelector('[name=kto]:checked')?.value || '';
  if (!kto) { toast('Wybierz, kto wysyła.', 'blad'); return; }
  if (!kod && !(await okno('Bez kodu nadania?', '<p>Kod z aplikacji InPost nie jest wpisany. Wysłać wiadomość bez niego?</p>',
    [{ etykieta: 'Wpiszę kod', wartosc: false, klasa: 'drugorzedny', autofocus: true }, { etykieta: 'Wyślij bez kodu', wartosc: true }]))) return;
  const nowy = { ...z, kod_nadania: kod, realizuje: kto, nadano: z.nadano || dataLok(), ...((z.typ === 'wysylka' || z.zrodlo === 'formularz' || z.dostawa) && kto ? { magazyn: kto === 'Grażynka' ? 'GR' : 'INC' } : {}) };
  const tekst = trescDlaWysylki(nowy, pozycjeZamowienia(z.id), klient(z.klient_id));
  // najpierw udostępnienie (przeglądarka pozwala na nie tylko zaraz po dotknięciu), potem zapis
  if (kanal === 'udostepnij' && navigator.share) {
    try { await navigator.share({ text: tekst }); } catch (e) { if (e.name !== 'AbortError') toast('Nie udało się udostępnić – tekst skopiowany.', 'blad'); }
  } else if (kanal === 'udostepnij') {
    try { await navigator.clipboard.writeText(tekst); } catch { /* bez schowka */ }
    toast('Tekst skopiowany – wklej go w grupie ZAMÓWIENIA na Messengerze.', 'ok', 6000);
  } else {
    otworzLink(linkWhatsAppDoGrupy(tekst));
  }
  await sync.zapisz([{ karta: 'ZAMOWIENIA', wiersze: [nowy] }]);
  await wczytaj();
  render(z.id);
}

function otworz(kanal, tel) {
  if (kanal === 'email') {
    const z = zamowienie(biezace);
    const mail = String(klient(z?.klient_id)?.email || '').trim();
    if (mail) otworzLink(linkEmail(mail, tematWiadomosci(z), tresc));
    return;
  }
  otworzLink(kanal === 'wa' ? linkWhatsApp(tel, tresc) : linkSms(tel, tresc));
}

async function zmienZamowienie(zmiana, komunikat) {
  const z = zamowienie(biezace);
  await sync.zapisz([{ karta: 'ZAMOWIENIA', wiersze: [{ ...z, ...zmiana }] }]);
  await wczytaj();
  toast(komunikat, 'ok');
  edycja = null;
  render(biezace);
}

async function klik(e) {
  const b = e.target.closest('[data-akcja]');
  if (!b) return;
  const z = zamowienie(biezace);
  const tel = telefonE164(klient(z?.klient_id)?.telefon);
  const akcja = b.dataset.akcja;
  if (akcja === 'sms' || akcja === 'wa' || akcja === 'email') otworz(akcja, tel);
  if (akcja === 'jezyk') {
    if (jezykZamowienia(z) === b.dataset.v) return;
    await sync.zapisz([{ karta: 'ZAMOWIENIA', wiersze: [{ ...z, jezyk: b.dataset.v }] }]);
    await wczytaj();
    biezace = null;   // treść od nowa w wybranym języku
    render(z.id);
    return;
  }
  if (akcja === 'sprawdz-przesylke') {
    b.disabled = true;
    try {
      const w = await wywolaj('sprawdzPrzesylki', { id: z.id, kto: ustawienia().kto || 'Stoisko' }, 60000);
      await sync.synchronizuj?.();
      await wczytaj();
      toast(w.bledy?.length ? 'InPost: ' + w.bledy.join(' ') : w.zmienione ? 'Zaktualizowano status przesyłki.' : 'Bez zmian w statusie.', w.bledy?.length ? 'blad' : 'ok', 6000);
      render(biezace);
    } catch (err) {
      toast(/Nieznana akcja/.test(err.message) ? 'Monitoring wymaga nowej wersji skryptu w arkuszu (v10).' : 'Nie udało się sprawdzić: ' + err.message, 'blad', 8000);
      b.disabled = false;
    }
    return;
  }
  if (akcja === 'zmien-wydarzenie') {
    const lista = dane.wydarzenia.filter(w => !/zako[nń]czon|zamkni|archiw/i.test(w.status || '') || w.id === z.wydarzenie_id || w.nazwa === z.wydarzenie);
    const obecne = z.wydarzenie_id || (dane.wydarzenia.find(w => w.nazwa === z.wydarzenie)?.id) || '';
    const reczne = z.wydarzenie && !dane.wydarzenia.some(w => w.id === obecne) ? z.wydarzenie : '';
    const odp = await okno('Wydarzenie zamówienia', `<p>Zamówienie ${esc(z.id)} liczy się w rozliczeniu wybranego wydarzenia (kasa i sprzedaż w Finansach).</p>
      <label class="pole"><span class="etykieta">Wydarzenie</span><select id="wyd-zam">
        <option value="">— bez wydarzenia —</option>
        ${reczne ? `<option value="__reczne" selected>${esc(reczne)} (wpisane ręcznie)</option>` : ''}
        ${lista.map(w => `<option value="${esc(w.id)}"${w.id === obecne ? ' selected' : ''}>${esc(w.nazwa)}${w.od ? ` (${esc(w.od)})` : ''}</option>`).join('')}
      </select></label>`, [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Zapisz', wartosc: true }]);
    if (!odp) return;
    const v = $('#wyd-zam')?.value ?? '';
    if (v === '__reczne') return;
    const w = dane.wydarzenia.find(x => x.id === v);
    await zmienZamowienie({ wydarzenie: w ? w.nazwa : '', wydarzenie_id: w ? w.id : '' }, w ? `Przypisano do wydarzenia „${w.nazwa}”.` : 'Usunięto przypisanie do wydarzenia.');
    return;
  }
  if (akcja === 'kurier-csv') {
    try { await eksportKuriera(z); } catch (err) { toast('Nie udało się utworzyć pliku: ' + err.message, 'blad', 7000); }
    return;
  }
  if (akcja === 'epp') {
    try {
      const w = await eksportujEpp([z.id]);
      if (w.bledy.length) toast(w.bledy.join(' '), 'blad', 8000);
      else { await wczytaj(); toast(`Pobrano: ${w.pliki.join(', ')}`, 'ok', 6000); render(biezace); }
    } catch (err) { toast('Nie udało się utworzyć pliku: ' + err.message, 'blad'); }
    return;
  }
  else if (akcja === 'potwierdz') await potwierdz(b.dataset.kanal, b);
  else if (akcja === 'kopiuj-pole') {
    try { await navigator.clipboard.writeText(b.dataset.tekst); toast(`Skopiowano: ${b.dataset.tekst}`, 'ok', 2000); }
    catch { toast(b.dataset.tekst, '', 6000); }
  }
  else if (akcja === 'forma-ed') {
    edycja.forma = b.dataset.forma;
    $$('[data-akcja="forma-ed"]').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.forma === edycja.forma)));
  } else if (akcja === 'kopiuj') {
    try { await navigator.clipboard.writeText(tresc); toast('Skopiowano treść wiadomości.', 'ok'); }
    catch { toast('Nie udało się skopiować – zaznacz tekst ręcznie.', 'blad'); }
  } else if (akcja === 'od-nowa') {
    tresc = trescWiadomosci(z, pozycjeZamowienia(z.id));
    $('#tresc').value = tresc;
  } else if (akcja === 'oplacone') {
    const pl = platnosciZamowienia(z).map(p => ({ ...p, zaplacone: true }));
    await zmienZamowienie({ status: STATUSY.oplacone, platnosci: JSON.stringify(pl), zaplacono: num(z.suma_brutto) }, `Zamówienie ${z.id} opłacone.`);
  } else if (akcja === 'anuluj') {
    const tak = await okno(`${z.status === STATUSY.nowe ? 'Odrzucić' : 'Anulować'} zamówienie ${z.id}?`,
      '<p>Zamówienie zostaje w arkuszu ze statusem „anulowane” i nie liczy się w rozliczeniach. Numer nie zostanie użyty ponownie.</p>',
      [{ etykieta: 'Nie', wartosc: false, klasa: 'drugorzedny', autofocus: true }, { etykieta: z.status === STATUSY.nowe ? 'Odrzuć' : 'Anuluj zamówienie', wartosc: true, klasa: 'niebezpieczny' }]);
    if (tak) await zmienZamowienie({ status: STATUSY.anulowane }, `Zamówienie ${z.id} anulowane.`);
  } else if (akcja === 'przywroc') {
    await zmienZamowienie({ status: PLATNE_POZNIEJ.has(z.forma_platnosci) ? STATUSY.czeka : STATUSY.oplacone }, `Zamówienie ${z.id} przywrócone.`);
  }
}

function wejscie(e) {
  if (e.target.id === 'tresc') { tresc = e.target.value; return; }
  const pole = e.target.dataset.ed;
  if (!pole || !edycja) return;
  const z = zamowienie(biezace);
  const poz = pozycjeZamowienia(z.id);
  if (pole === 'koszt') edycja.kosztTxt = e.target.value;
  else {
    const li = e.target.closest('[data-poz]');
    const st = edycja.pozycje.get(li.dataset.poz);
    if (pole === 'cena') st.cenaTxt = e.target.value;
    if (pole === 'ilosc') st.iloscTxt = e.target.value;
    const p = poz.find(x => x.id === li.dataset.poz);
    const w = wartoscEd(p);
    $('.poz-wartosc', li).textContent = isFinite(w) ? kwotaTxt(w) : '—';
  }
  const s = zaokr(sumaProdEd(poz) + kosztEd(z));
  $('#suma-ed').textContent = isFinite(s) ? kwotaTxt(s) : '—';
}

async function submit(form, e) {
  if (form.dataset.forma === 'wysylka') { await przekazWysylke(form, e?.submitter?.dataset.kanal || 'udostepnij'); return; }
  if (form.dataset.forma !== 'paragon') return;
  const nr = form.elements.nr.value.trim();
  const z = zamowienie(biezace);
  if (nr === String(z.nr_dok_sgt || '')) return;
  await zmienZamowienie({ nr_dok_sgt: nr }, nr ? `Zapisano paragon ${nr}.` : 'Usunięto numer paragonu.');
}

export const ekran = { render, klik, wejscie, submit };
