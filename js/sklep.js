// Ekran „Sklep” (#sklep): link do formularza zamówień dla klientów, katalog produktów,
// grupy cenowe (np. Hurt −30%) i cennik wysyłek.

import { $, esc, kwotaTxt, num, liczba, liczbaNaTekst, uuid, toast, okno, dataLok } from './util.js';
import { dane, wczytaj, aktywny, kategorieFormularza, ustawienieTekst, pozycjeZamowienia, kontoOfi } from './dane.js';
import { GRUPY_SPOZA, kartotekaSpoza, MAGAZYNY, STATUSY, czyTransport } from './konfiguracja.js';
import { trescEppMM, naCp1250, FIRMA_INCO } from './epp.js';
import { pobierzPlik } from './eksport-epp.js';
import { ADRES_FORMULARZA, PRZYKLADOWE_WYSYLKI, TRANSPORT_DOMYSLNY, SYMBOL_TRANSPORTU, KOLEJNOSC_KATEGORII, ZASIEGI, JEZYKI_FORMULARZA } from './konfiguracja.js';
import { wywolaj, ustawienia, wersjaApi } from './api.js';
import * as sync from './sync.js';

const prawda = v => v === true || String(v) === 'true';
const kwotaPola = v => (v === '' || v == null ? '' : liczbaNaTekst(num(v)));

function htmlWysylek() {
  if (!dane.wysylki.length) return '<p class="pusto">Nie ma jeszcze metod wysyłki. Dodaj gotową poniżej albo własną.</p>';
  return `<ul class="lista-edycji">${dane.wysylki.map(w => `<li>
    <form data-forma="wysylka" data-id="${esc(w.id)}" class="edycja-wiersza${aktywny(w) ? '' : ' nieaktywna'}">
      <p class="znaczniki-wys">${[(ZASIEGI.find(([k]) => k === (w.zasieg || 'pl')) || [])[1], prawda(w.pobranie) ? 'pobranie' : '', prawda(w.do_ustalenia) ? 'koszt do ustalenia' : '', aktywny(w) ? '' : 'ukryta'].filter(Boolean).map(z => `<span class="status">${esc(z)}</span>`).join(' ')}</p>
      <label class="pole szeroka"><span class="etykieta">Nazwa</span><input name="nazwa" value="${esc(w.nazwa)}" autocomplete="off"></label>
      <label class="pole"><span class="etykieta">Cena</span><input name="cena" inputmode="decimal" value="${esc(kwotaPola(w.cena))}" placeholder="0,00"></label>
      <label class="pole"><span class="etykieta">Darmowa od</span><input name="darmowa_od" inputmode="decimal" value="${esc(kwotaPola(w.darmowa_od))}" placeholder="nigdy"></label>
      <label class="pole"><span class="etykieta">Cena w EUR</span><input name="cena_eur" inputmode="decimal" value="${esc(kwotaPola(w.cena_eur))}" placeholder="z kursu"></label>
      <label class="pole"><span class="etykieta">Dla kogo</span><select name="zasieg">${ZASIEGI.map(([k, n]) => `<option value="${k}" ${(w.zasieg || 'pl') === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <label class="pole"><span class="etykieta">Kolejność</span><input name="kolejnosc" inputmode="numeric" value="${esc(w.kolejnosc ?? '')}"></label>
      <label class="pole szeroka"><span class="etykieta">Opis dla klienta</span><input name="opis" value="${esc(w.opis || '')}" autocomplete="off"></label>
      <label class="przelacznik"><input type="checkbox" name="wymaga_adresu" ${prawda(w.wymaga_adresu) ? 'checked' : ''}> wymaga adresu / paczkomatu</label>
      <label class="przelacznik"><input type="checkbox" name="pobranie" ${prawda(w.pobranie) ? 'checked' : ''}> za pobraniem (klient płaci przy odbiorze)</label>
      <label class="przelacznik"><input type="checkbox" name="do_ustalenia" ${prawda(w.do_ustalenia) ? 'checked' : ''}> koszt do ustalenia (klient widzi „do ustalenia”, kwotę wpiszesz przy sprawdzaniu)</label>
      <label class="przelacznik"><input type="checkbox" name="aktywna" ${aktywny(w) ? 'checked' : ''}> widoczna dla klientów</label>
      <div class="przyciski"><button type="submit">Zapisz</button></div>
    </form></li>`).join('')}</ul>`;
}

function htmlGrup() {
  return `${dane.grupyCenowe.length ? `<ul class="lista-edycji">${dane.grupyCenowe.map(g => `<li>
    <form data-forma="grupa" data-id="${esc(g.id)}" class="edycja-wiersza${aktywny(g) ? '' : ' nieaktywna'}">
      <label class="pole szeroka"><span class="etykieta">Nazwa grupy</span><input name="nazwa" value="${esc(g.nazwa)}" autocomplete="off"></label>
      <label class="pole"><span class="etykieta">Rabat %</span><input name="rabat_proc" inputmode="decimal" value="${esc(String(num(g.rabat_proc)).replace('.', ','))}"></label>
      <label class="przelacznik"><input type="checkbox" name="aktywna" ${aktywny(g) ? 'checked' : ''}> aktywna</label>
      <span class="podpowiedz">${dane.klienci.filter(k => String(k.grupa) === String(g.id)).length} klientów</span>
      <div class="przyciski"><button type="submit">Zapisz</button></div>
    </form></li>`).join('')}</ul>` : '<p class="pusto">Nie ma jeszcze grup cenowych.</p>'}
    <form data-forma="nowa-grupa" class="edycja-wiersza">
      <label class="pole szeroka"><span class="etykieta">Nowa grupa</span><input name="nazwa" placeholder="np. Hurt" autocomplete="off"></label>
      <label class="pole"><span class="etykieta">Rabat %</span><input name="rabat_proc" inputmode="decimal" placeholder="np. 30"></label>
      <div class="przyciski"><button type="submit">Dodaj grupę</button></div>
    </form>`;
}

/** Zamówienia (nieanulowane) z pozycjami spoza cennika bez grupy – do poprawienia przed eksportem do Subiekta. */
function zamowieniaBezGrupy() {
  return dane.zamowienia.filter(z => z.status !== STATUSY.anulowane)
    .map(z => ({ z, poz: pozycjeZamowienia(z.id).filter(p => !String(p.symbol || '').trim() && !czyTransport(p.symbol)) }))
    .filter(x => x.poz.length);
}

/** Plik EPP: kartoteki zbiorcze (towary, cena 0) + PW z ilością na wybrany magazyn. */
function plikPwSpoza(magazyn, ilosc) {
  const podmiot = magazyn === 'ONE' ? 'OFI' : 'INCO';
  const nazwy = { INC: 'Glowny', GR: 'Grazanka', ONE: 'Glowny' };
  const firma = { ...FIRMA_INCO, ...(podmiot === 'OFI' ? { symbol: 'OFI', nazwa: 'OFI_OneRiver' } : {}), magazyn, magazynNazwa: nazwy[magazyn] || magazyn, magazynOpis: nazwy[magazyn] || magazyn };
  const data = dataLok();
  const pozycje = GRUPY_SPOZA.map(g => ({ ...kartotekaSpoza(g, podmiot), ilosc }));
  const tresc = trescEppMM(firma, [{ typ: 'PW', numer: 1, pelnyNumer: `PW SPOZA ${magazyn} ${data}`, data, wystawca: ustawienia().kto || 'Stoisko',
    podtytul: 'Kartoteki spoza cennika', uwagi: `Stan poczatkowy kartotek spoza cennika (${podmiot}, magazyn ${magazyn})`, pozycje }]);
  pobierzPlik(`Kartoteki_spoza_cennika_${podmiot}_PW_${magazyn}.epp`, naCp1250(tresc));
}

function render() {
  const bezGrupy = zamowieniaBezGrupy();
  const kat = dane.cennik.length;
  const produktow = dane.produkty.length;
  const zZdj = dane.produkty.filter(p => p.zdjecie).length;
  const api = wersjaApi();
  const istniejace = new Set(dane.wysylki.map(w => String(w.nazwa)));
  $('#widok').innerHTML = `
  <section class="ekran ustawienia">
    <h1>Sklep</h1>
    ${api && api < 7 ? `<p class="pasek-info blad">Skrypt arkusza ma wersję ${api}. Formularz dla klientów, wysyłki i ceny specjalne działają od wersji 7 – wklej nowy Kod.gs.</p>` : ''}

    <article class="panel${dane.zapotrzebowania.some(z => ['nowe', 'sprawdzone'].includes(z.status || 'nowe')) ? ' wyroznij' : ''}">
      <h2>Grażynka</h2>
      ${(() => { const n = dane.zapotrzebowania.filter(z => (z.status || 'nowe') === 'nowe').length; const s = dane.zapotrzebowania.filter(z => z.status === 'sprawdzone').length;
        return `<p>${n ? `<b>${n} ${n === 1 ? 'nowe zapotrzebowanie' : 'nowe zapotrzebowania'}</b>. ` : 'Brak nowych zapotrzebowań. '}${s ? `<b>${s} do zatwierdzenia</b> (policzone przez Grażynkę). ` : ''}Instrukcji: ${dane.instrukcje.length}.</p>`; })()}
      <div class="przyciski"><a class="przycisk" href="#potrzebuje">Zapotrzebowanie i przesunięcia (MM)</a><a class="przycisk drugorzedny" href="#inwentaryzacja">Inwentaryzacja${dane.inwentaryzacje.some(z => z.status === 'policzone') ? ' (do zatwierdzenia)' : ''}</a><a class="przycisk drugorzedny" href="#instrukcje">Instrukcje dla Grażynki</a></div>
    </article>

    <article class="panel" id="formularz-klienta">
      <h2>Formularz zamówień dla klientów</h2>
      <p>Klient sam wybiera produkty (ze zdjęciami i ilościami), dostawę i podaje dane – krok po kroku. Zamówienie przychodzi do Ciebie jako „nowe” z powiadomieniem.</p>
      <p class="podpowiedz">Link ogólny (ceny katalogowe): <a href="${esc(ADRES_FORMULARZA)}" target="_blank" rel="noopener">${esc(ADRES_FORMULARZA)}</a><br>
        Link z cenami i danymi konkretnego klienta wyślesz z jego karty (Klienci → klient → „Wyślij link do zamówienia”).</p>
      <div class="przyciski"><button type="button" data-akcja="udostepnij-formularz">Wyślij link…</button><button type="button" class="drugorzedny" data-akcja="kopiuj-formularz">Kopiuj link</button></div>
      <p class="podpowiedz">Dla klientów zagranicznych – formularz od razu w ich języku (cenę w € albo zł klient wybiera sam):</p>
      <div class="chipy">${JEZYKI_FORMULARZA.filter(([k]) => k !== 'pl').map(([k, n]) => `<button type="button" class="chip" data-akcja="kopiuj-formularz" data-lang="${k}">Kopiuj link – ${esc(n)}</button>`).join('')}</div>
      <form data-forma="kategorie" class="edycja-wiersza">
        <span class="etykieta">Kategorie w formularzu</span>
        <div class="chipy">${KOLEJNOSC_KATEGORII.map(k => `<label class="przelacznik"><input type="checkbox" name="kat" value="${esc(k)}" ${kategorieFormularza().includes(k) ? 'checked' : ''}> ${esc(k)}</label>`).join('')}</div>
        <div class="przyciski"><button type="submit" class="drugorzedny">Zapisz kategorie</button></div>
      </form>
    </article>

    <article class="panel" id="cennik-dostaw">
      <h2>Cennik dostaw</h2>
      <p class="podpowiedz">Te metody i ceny widzi klient w formularzu. „Darmowa od” – od jakiej kwoty zakupów dostawa jest gratis (puste = nigdy). Zmiana działa w formularzu po ok. 10 minutach.</p>
      ${htmlWysylek()}
      <p class="podpowiedz">Pobranie: dodaj osobną metodę (np. „Paczkomat InPost – za pobraniem”) z własną ceną, np. 21 zł. „Koszt do ustalenia”: klient widzi „do ustalenia”, a kwotę wpisujesz przy sprawdzaniu zamówienia. Kraj, dla którego nie ma żadnej metody „Za granicą”, klient też może wybrać – poda adres, a Ty wycenisz wysyłkę w zamówieniu.</p>
      ${PRZYKLADOWE_WYSYLKI.some(w => !istniejace.has(w.nazwa)) ? `<p class="etykieta">Dodaj gotową metodę:</p>
      <div class="chipy">${PRZYKLADOWE_WYSYLKI.map((w, i) => istniejace.has(w.nazwa) ? '' : `<button type="button" class="chip" data-akcja="dodaj-wysylke" data-i="${i}">+ ${esc(w.nazwa)}</button>`).join('')}</div>` : ''}
      <div class="przyciski"><button type="button" class="drugorzedny" data-akcja="dodaj-wysylke" data-i="-1">+ Własna metoda</button></div>
    </article>

    <article class="panel">
      <h2>Poziomy cen</h2>
      <p>Tabele cen detalicznych i hurtowych dla Rapé (rodzaj × gramatura) i Zielarni. Klientowi przypisujesz poziom w jego karcie.</p>
      <p>${dane.poziomy.filter(aktywny).length} poziomów.</p>
      <div class="przyciski"><a class="przycisk" href="#poziomy/rape">Poziomy Rapé</a><a class="przycisk drugorzedny" href="#poziomy/zielarnia">Poziomy Zielarni</a></div>
    </article>

    <article class="panel">
      <h2>Katalog produktów</h2>
      <p>${dane.zKatalogu
        ? `${kat} pozycji w ${produktow} produktach (warianty gramatur i rozmiarów razem)${zZdj ? `, ${zZdj} ze zdjęciem ze sklepu` : ''}. Źródło: arkusz „Cennik OneRiver” (Subiekt), odświeżany co godzinę.`
        : 'Katalog jeszcze nie został pobrany z „Cennik OneRiver” – na razie ceny pochodzą ze sprzedaży z Subiekta.'}</p>
      ${dane.stanyZDnia ? `<p>Stany (INC Główny + ONE Główny + Grazanka, minus rezerwacje) z arkusza magazynu z ${esc(new Date(dane.stanyZDnia).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }))}. Aktualizują się po imporcie stanów z Subiekta w arkuszu magazynu.</p>` : ''}
      <div class="przyciski"><button type="button" data-akcja="odswiez-katalog">Odśwież katalog teraz</button></div>
    </article>

    <article class="panel${bezGrupy.length ? ' wyroznij' : ''}" id="kartoteki-spoza">
      <h2>Kartoteki spoza cennika (Subiekt)</h2>
      <p>Produkt spoza cennika sprzedajesz jako „+ Pozycja spoza cennika” (podmiot, grupa, nazwa, cena). W Subiekcie trafia na kartotekę grupy –
        INCO: ${GRUPY_SPOZA.map(g => esc(kartotekaSpoza(g, 'INCO').symbol)).join(', ')}; OFI: ${GRUPY_SPOZA.map(g => esc(kartotekaSpoza(g, 'OFI').symbol)).join(', ')} – a nazwa i uwaga do uwag dokumentu.</p>
      <form data-forma="pw-spoza" class="edycja-wiersza">
        <div class="spoza-rzad">
          <label class="pole"><span class="etykieta">Magazyn</span><select name="magazyn">${MAGAZYNY.map(([m, n]) => `<option value="${m}">${esc(n)}</option>`).join('')}</select></label>
          <label class="pole"><span class="etykieta">Ilość każdej kartoteki</span><input name="ilosc" inputmode="numeric" value="1000"></label>
        </div>
        <div class="przyciski"><button type="submit">⬇︎ Pobierz plik EPP (kartoteki + PW)</button></div>
      </form>
      <p class="podpowiedz">Plik zakłada kartoteki (towary, cena 0, właściwe grupy) i dokument PW z podaną ilością na wybrany magazyn.
        Wczytaj go w Subiekcie danej firmy (Operacje → Odbierz z… → Plik EDI++). Magazyn ONE to plik dla OFI.</p>
      ${bezGrupy.length ? `<h3>Zamówienia z pozycjami bez grupy (${bezGrupy.length})</h3>
        <p class="podpowiedz">Bez grupy nie da się ich wysłać do Subiekta. Otwórz, wybierz grupę przy pozycji i zapisz.</p>
        <ul class="lista-spoza">${bezGrupy.map(({ z, poz }) => `<li><a href="#edytuj/${encodeURIComponent(z.id)}"><b>${esc(z.id)}</b> · ${esc(String(z.data || '').slice(0, 10))}</a>
          <small>${poz.map(p => esc(p.nazwa || '(bez nazwy)')).join(', ')}</small></li>`).join('')}</ul>` : ''}
    </article>

    <article class="panel">
      <h2>Grupy cenowe</h2>
      <p class="podpowiedz">Rabat grupy działa na cały katalog. Klientowi przypisujesz grupę w jego karcie; tam też ustawisz własny rabat albo ceny specjalne na wybrane produkty.</p>
      <div id="grupy">${htmlGrup()}</div>
    </article>

    <article class="panel${kontoOfi() ? '' : ' wyroznij'}" id="konto-ofi">
      <h2>Konto firmowe (produkty OFI)</h2>
      <p class="podpowiedz">Za produkty z cennika OFI klient płaci przelewem na to konto, za INCO – na konto z Ustawień (mBank). Zamówienie z produktami z obu firm ma dwa kody QR i dwa przelewy w wiadomości. Ustawienie jest wspólne dla wszystkich urządzeń.</p>
      <form data-forma="konto-ofi" class="edycja-wiersza">
        <label class="pole szeroka"><span class="etykieta">Odbiorca</span><input name="odbiorca" autocomplete="off" value="${esc(ustawienieTekst('odbiorca_ofi') || 'ONE RIVER sp. z o.o.')}"></label>
        <label class="pole szeroka"><span class="etykieta">Numer konta (26 cyfr)</span><input name="konto" inputmode="numeric" autocomplete="off" value="${esc(kontoOfi()?.konto || ustawienieTekst('konto_ofi'))}" placeholder="00 0000 0000 0000 0000 0000 0000"></label>
        <label class="pole szeroka"><span class="etykieta">Adres odbiorcy (nieobowiązkowo)</span><input name="adres" autocomplete="off" value="${esc(ustawienieTekst('adres_ofi'))}" placeholder="np. Nowogrodzka 64/43, 02-014 Warszawa"></label>
        <div class="przyciski"><button type="submit">Zapisz konto</button></div>
      </form>
    </article>

    <article class="panel">
      <h2>Transport</h2>
      <form data-forma="transport" class="edycja-wiersza">
        <label class="pole"><span class="etykieta">Domyślny koszt transportu (zł)</span>
          <input name="kwota" inputmode="decimal" value="${esc(liczbaNaTekst(liczba(ustawienieTekst('transport_domyslny') || String(TRANSPORT_DOMYSLNY))))}"></label>
        <div class="przyciski"><button type="submit">Zapisz</button></div>
      </form>
      <p class="podpowiedz">Przy wysyłce InPost transport jest osobną pozycją zamówienia (symbol ${esc(SYMBOL_TRANSPORTU)}) – trafi na paragon jako usługa.</p>
    </article>
  </section>`;
}

async function zapiszWiersz(karta, wiersz, komunikat) {
  await sync.zapisz([{ karta, wiersze: [wiersz] }]);
  await wczytaj();
  toast(komunikat, 'ok');
  render();
}

function kwotaZPola(v) {
  const t = String(v || '').trim();
  if (!t) return '';
  const n = liczba(t);
  return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

async function submit(form) {
  const f = form.elements;
  if (form.dataset.forma === 'pw-spoza') {
    const n = Math.round(liczba(f.ilosc.value));
    if (!(n > 0)) { toast('Wpisz ilość.', 'blad'); return; }
    plikPwSpoza(f.magazyn.value, n);
    toast(`Pobrano plik: ${GRUPY_SPOZA.length} kartotek po ${n} szt. na magazyn ${f.magazyn.value}.`, 'ok');
    return;
  }
  if (form.dataset.forma === 'konto-ofi') {
    const konto = f.konto.value.replace(/\s+/g, '');
    if (konto && !/^\d{26}$/.test(konto)) return toast('Numer konta ma 26 cyfr (bez PL).', 'blad');
    await sync.zapisz([{ karta: 'USTAWIENIA', wiersze: [
      { id: 'konto_ofi', tresc: konto, opis: 'Konto firmowe do przelewów za produkty OFI' },
      { id: 'odbiorca_ofi', tresc: f.odbiorca.value.trim(), opis: 'Odbiorca przelewów za produkty OFI' },
      { id: 'adres_ofi', tresc: f.adres.value.trim(), opis: 'Adres odbiorcy przelewów za produkty OFI' }] }]);
    await wczytaj();
    toast(konto ? 'Zapisano konto firmowe dla produktów OFI.' : 'Usunięto konto firmowe – całość płatności na konto z Ustawień.', 'ok');
    render();
    return;
  }
  if (form.dataset.forma === 'transport') {
    const k = kwotaZPola(f.kwota.value);
    if (k === '' || Number.isNaN(k)) return toast('Wpisz kwotę transportu.', 'blad');
    await zapiszWiersz('USTAWIENIA', { id: 'transport_domyslny', tresc: String(k), opis: 'Domyślny koszt transportu przy wysyłce (zł)' }, `Domyślny transport: ${liczbaNaTekst(k)} zł.`);
    return;
  }
  if (form.dataset.forma === 'kategorie') {
    const wybrane = [...form.querySelectorAll('[name=kat]:checked')].map(i => i.value);
    if (!wybrane.length) return toast('Zaznacz przynajmniej jedną kategorię.', 'blad');
    await zapiszWiersz('USTAWIENIA', { id: 'kategorie_formularza', tresc: wybrane.join('|'), opis: 'Kategorie widoczne w formularzu zamówień (oddzielone |)' },
      `Formularz pokazuje: ${wybrane.join(', ')}.`);
    return;
  }
  if (form.dataset.forma === 'wysylka') {
    const w = dane.wysylki.find(x => String(x.id) === form.dataset.id);
    const cena = kwotaZPola(f.cena.value);
    const darmowa = kwotaZPola(f.darmowa_od.value);
    if (!f.nazwa.value.trim()) return toast('Wpisz nazwę metody.', 'blad');
    if ((cena === '' && !f.do_ustalenia.checked) || Number.isNaN(cena)) return toast('Wpisz cenę wysyłki (0 dla darmowej) albo zaznacz „koszt do ustalenia”.', 'blad');
    if (Number.isNaN(darmowa)) return toast('Sprawdź kwotę „darmowa od”.', 'blad');
    const cenaEur = kwotaZPola(f.cena_eur.value);
    if (Number.isNaN(cenaEur)) return toast('Sprawdź cenę w EUR.', 'blad');
    await zapiszWiersz('WYSYLKI', { ...w, nazwa: f.nazwa.value.trim(), opis: f.opis.value.trim(), cena, darmowa_od: darmowa,
      kolejnosc: f.kolejnosc.value.trim() === '' ? '' : Number(f.kolejnosc.value) || 0,
      wymaga_adresu: f.wymaga_adresu.checked, pobranie: f.pobranie.checked, do_ustalenia: f.do_ustalenia.checked, zasieg: f.zasieg.value, cena_eur: cenaEur,
      aktywna: f.aktywna.checked }, `Zapisano: ${f.nazwa.value.trim()}.`);
  } else if (form.dataset.forma === 'grupa' || form.dataset.forma === 'nowa-grupa') {
    const nowa = form.dataset.forma === 'nowa-grupa';
    const g = nowa ? { id: uuid(), opis: '' } : dane.grupyCenowe.find(x => String(x.id) === form.dataset.id);
    const rabat = kwotaZPola(f.rabat_proc.value);
    if (!f.nazwa.value.trim()) return toast('Wpisz nazwę grupy.', 'blad');
    if (rabat === '' || Number.isNaN(rabat) || rabat >= 100) return toast('Rabat: liczba od 0 do 99.', 'blad');
    await zapiszWiersz('GRUPY_CENOWE', { ...g, nazwa: f.nazwa.value.trim(), rabat_proc: rabat, aktywna: nowa ? true : f.aktywna.checked },
      `Zapisano grupę ${f.nazwa.value.trim()}.`);
  }
}

async function klik(e) {
  const b = e.target.closest('[data-akcja]');
  if (!b) return;
  const akcja = b.dataset.akcja;
  if (akcja === 'kopiuj-formularz') {
    const link = ADRES_FORMULARZA + (b.dataset.lang ? '#lang=' + b.dataset.lang : '');
    try { await navigator.clipboard.writeText(link); toast('Skopiowano link do formularza.', 'ok'); } catch { toast(link, '', 8000); }
  } else if (akcja === 'udostepnij-formularz') {
    const tresc = `Zamówienie ONE RIVER – wybierz produkty i dostawę tutaj: ${ADRES_FORMULARZA}`;
    if (navigator.share) { try { await navigator.share({ title: 'Zamówienie ONE RIVER', text: tresc }); } catch { /* anulowano */ } }
    else { try { await navigator.clipboard.writeText(tresc); toast('Skopiowano wiadomość z linkiem.', 'ok'); } catch { toast(tresc, '', 8000); } }
  } else if (akcja === 'dodaj-wysylke') {
    const wzor = PRZYKLADOWE_WYSYLKI[Number(b.dataset.i)] || { nazwa: 'Nowa metoda', opis: '', wymaga_adresu: true };
    await zapiszWiersz('WYSYLKI', { id: uuid(), nazwa: wzor.nazwa, opis: wzor.opis, cena: wzor.do_ustalenia ? '' : 0, darmowa_od: '', wymaga_adresu: wzor.wymaga_adresu, pobranie: Boolean(wzor.pobranie),
      do_ustalenia: Boolean(wzor.do_ustalenia), zasieg: wzor.zasieg || 'pl', cena_eur: '',
      kolejnosc: dane.wysylki.length + 1, aktywna: false }, `Dodano: ${wzor.nazwa}. Wpisz cenę i zaznacz „widoczna dla klientów”.`);
  } else if (akcja === 'odswiez-katalog') {
    if (!navigator.onLine) return toast('Odświeżenie katalogu wymaga internetu.', 'blad');
    b.disabled = true;
    b.textContent = 'Odświeżam… (do minuty)';
    try {
      const w = await wywolaj('odswiezKatalog', { kto: ustawienia().kto }, 300000);
      await sync.synchronizuj();
      await wczytaj();
      toast(`Katalog: ${w.produktow} pozycji${w.zdjec ? `, ${w.zdjec} ze zdjęciem` : ''}${w.na_stanie != null ? `, ${w.na_stanie} na stanie` : ''}.`, 'ok', 6000);
      render();
    } catch (err) {
      toast('Nie udało się odświeżyć katalogu: ' + err.message, 'blad', 8000);
      b.disabled = false;
      b.textContent = 'Odśwież katalog teraz';
    }
  }
}

export const ekran = { render, klik, submit };
