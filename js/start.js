// Ekran „Nowe” (#nowe): wybór wydarzenia i rodzaju sprzedaży.
// Wydarzenie zostaje zapamiętane (Ustawienia: wydarzenie, wydarzenie_id) do zmiany i dotyczy tylko sprzedaży na miejscu.
// „Na miejscu” → prosty ekran krok po kroku (#miejsce; INCO, magazyn INC – Elsterska),
// „Wysyłka” → dotychczasowy formularz z etapami (#paczka; INCO, magazyn Elsterska albo Grażynka).
// Nowe wydarzenie założone tutaj trafia do Finansów (BUDZETY, rodzaj „wydarzenie”) razem z listą dla Stoiska (USTAWIENIA).

import { $, esc, toast, okno, dataLok, dataKrotko, uuid, bezSkoku, liczbaNaTekst, kwotaTxt } from './util.js';
import { dane, wczytaj, PREFIKS_WYDARZENIA } from './dane.js';
import { ustawienia, zapiszUstawienia, gotowe } from './api.js';
import { szkicMiejsca } from './prosty.js';
import * as sync from './sync.js';

const tydzienTemu = () => new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
/** Wydarzenia do wyboru: aktywne, które się nie skończyły dawniej niż tydzień temu (i zawsze to wybrane). */
const wydarzeniaDoWyboru = u => dane.wydarzenia.filter(w => w.id === u.wydarzenie_id
  || (!/zako[nń]czon|zamkni|archiw/i.test(w.status || '') && (!w.do || w.do >= tydzienTemu())));
const daty = w => (w.od ? ` · ${dataKrotko(w.od)}${w.do && w.do !== w.od ? ' – ' + dataKrotko(w.do) : ''}` : '');

function szkicWysylki() {
  try {
    const z = JSON.parse(localStorage.getItem('or-stoisko-szkic-2') || 'null');
    return z && z.typ === 'wysylka' && Array.isArray(z.koszyk) ? z.koszyk.length : 0;
  } catch { return 0; }
}

function render() {
  if (!gotowe()) { location.replace('#ustawienia'); return; }
  const u = ustawienia();
  const lista = wydarzeniaDoWyboru(u);
  const wybrane = dane.wydarzenia.find(w => w.id === u.wydarzenie_id);
  const reczne = u.wydarzenie && !wybrane ? u.wydarzenie : '';
  const m = szkicMiejsca(), w = szkicWysylki();
  $('#widok').innerHTML = `
  <section class="ekran start">
    <h1>Nowe zamówienie</h1>
    <div class="panel start-wyd">
      <label class="pole"><span class="etykieta">Wydarzenie</span>
        <select data-pole="wyd">
          <option value="">— bez wydarzenia (sprzedaż w Elsterskiej) —</option>
          ${reczne ? `<option value="txt:${esc(reczne)}" selected>${esc(reczne)} (wpisane ręcznie)</option>` : ''}
          ${lista.map(x => `<option value="${esc(x.id)}"${x.id === u.wydarzenie_id ? ' selected' : ''}>${esc(x.nazwa + daty(x))}</option>`).join('')}
        </select></label>
      <div class="przyciski"><button type="button" class="drugorzedny" data-akcja="nowe-wydarzenie">+ Nowe wydarzenie</button></div>
      <p class="podpowiedz">Dotyczy tylko sprzedaży na miejscu i zostaje, dopóki go nie zmienisz. Sprzedaż i gotówka liczą się w tym wydarzeniu w Finansach.</p>
    </div>
    <div class="start-przyciski">
      <a class="start-btn start-miejsce" href="#miejsce">
        <span class="start-ikona" aria-hidden="true">🛍️</span><b>Na miejscu</b>
        <small>${wybrane || reczne ? esc(wybrane?.nazwa || reczne) : 'bez wydarzenia'}</small>
        ${m ? `<em>w koszyku: ${m.sztuk} szt. · ${esc(kwotaTxt(m.razem))}</em>` : ''}</a>
      <a class="start-btn start-wysylka" href="#paczka">
        <span class="start-ikona" aria-hidden="true">📦</span><b>Wysyłka</b>
        <small>Elsterska albo Grażynka</small>
        ${w ? `<em>rozpoczęta: ${w} ${w === 1 ? 'pozycja' : 'pozycje'}</em>` : ''}</a>
    </div>
    <div class="przyciski start-glos"><a class="przycisk drugorzedny" href="#glos">🎤 Na miejscu – głosowo <small>(eksperyment)</small></a></div>
  </section>`;
}

async function nowe() {
  const dzis = dataLok();
  const html = `<label class="pole"><span class="etykieta">Nazwa</span><input name="nazwa" autocomplete="off" placeholder="np. Kiermasz w Koneserze" autofocus></label>
    <div class="spoza-rzad">
      <label class="pole"><span class="etykieta">Od</span><input type="date" name="od" value="${dzis}"></label>
      <label class="pole"><span class="etykieta">Do</span><input type="date" name="do" value="${dzis}"></label>
    </div>
    <label class="pole"><span class="etykieta">Miejsce (nieobowiązkowo)</span><input name="miejsce" autocomplete="off"></label>
    <p class="podpowiedz">Wydarzenie pojawi się w Finansach (Budżety i cele) – tam dopiszesz koszty, cenę biletu itp.</p>`;
  const ok = await okno('Nowe wydarzenie', html, [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Utwórz', wartosc: true }]);
  const f = $('#okno form');
  const v = n => String(f?.elements[n]?.value || '').trim();
  if (!ok) return;
  const nazwa = v('nazwa'), od = v('od') || dzis, do_ = v('do') && v('do') >= od ? v('do') : od, miejsce = v('miejsce');
  if (!nazwa) { toast('Wpisz nazwę wydarzenia.', 'blad'); return; }
  if (dane.wydarzenia.some(w => w.nazwa.toLowerCase() === nazwa.toLowerCase())) { toast('Wydarzenie o tej nazwie już jest – wybierz je z listy.', 'blad', 5000); return; }
  const id = uuid();
  const dni = Math.max(1, Math.round((new Date(do_) - new Date(od)) / 86400000) + 1);
  const pozycje = [['koszt', 'Lokal', ''], ['koszt', 'Artyści', ''], ['koszt', 'Technika', 'Nagłośnienie'], ['koszt', 'Technika', 'Światło'],
    ['koszt', 'Promocja i marketing', 'Materiały promocyjne'], ['koszt', 'Transport', ''], ['koszt', 'Catering', 'Catering dla artystów i zespołu'],
    ['przychód', 'Bilety', 'Platforma biletowa']].map(([typ, kategoria, pozycja], i) => ({
    id: uuid(), budzet: id, typ, kategoria, pozycja, odpowiedzialny: '', kwota_planowana: '', decyzja: 'tak', uwagi: '', kolejnosc: i + 1, status: 'aktywna' }));
  await sync.zapisz([
    { karta: 'BUDZETY', wiersze: [{ id, nazwa, rodzaj: 'wydarzenie', kwota: '', waluta: 'PLN', okres: '', data_od: od, data_do: do_, kategorie: '', konta: '', podmiot: '',
      kolor: '#F3DDA9', status: 'aktywny', opis: 'Założone w Stoisku', miejsce, dni, cena_biletu: '', pojemnosc: '', prowizja_proc: '', zrodlo_przychodu: '' }] },
    { karta: 'BUDZET_POZYCJE', wiersze: pozycje },
    { karta: 'USTAWIENIA', wiersze: [{ id: PREFIKS_WYDARZENIA + id, opis: nazwa, tresc: JSON.stringify({ od, do: do_, miejsce, podmiot: '', status: 'aktywny' }) }] },
  ]);
  zapiszUstawienia({ wydarzenie: nazwa, wydarzenie_id: id });
  await wczytaj();
  toast(`Utworzono wydarzenie: ${nazwa}. Jest już w Finansach.`, 'ok', 5000);
  bezSkoku(render);
}

async function klik(e) {
  const a = e.target.closest('[data-akcja]');
  if (a?.dataset.akcja === 'nowe-wydarzenie') await nowe();
}

function zmiana(e) {
  if (e.target.dataset.pole !== 'wyd') return;
  const v = e.target.value;
  const u = ustawienia();
  if (!v) zapiszUstawienia({ wydarzenie: '', wydarzenie_id: '' });
  else if (v.startsWith('txt:')) zapiszUstawienia({ wydarzenie: v.slice(4), wydarzenie_id: '' });
  else { const w = dane.wydarzenia.find(x => x.id === v); if (w) zapiszUstawienia({ wydarzenie: w.nazwa, wydarzenie_id: w.id }); }
  toast(ustawienia().wydarzenie ? `Wydarzenie: ${ustawienia().wydarzenie}` : 'Bez wydarzenia – sprzedaż w Elsterskiej', 'ok', 2500);
  if (u.wydarzenie_id !== ustawienia().wydarzenie_id) bezSkoku(render);
}

export const ekran = { render, klik, zmiana };
