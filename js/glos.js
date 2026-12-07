// Zamówienie głosowe „Na miejscu” (#glos) – eksperymentalne.
// Mówisz (🎤 – rozpoznawanie mowy przeglądarki) albo dyktujesz klawiaturą (Wispr Flow, 🎙 na klawiaturze telefonu) do pola tekstu.
// Analiza na bieżąco (reguły w telefonie, glos-analiza.js) → podsumowanie: pozycje, płatność, klient, ostrzeżenia.
// Blokują zapis: brak produktu / niejednoznaczny produkt, brak gramatury (wariantu), brak formy płatności.
// Ostrzeżenia (nie blokują): brak na stanie INC, nierozpoznane słowa, nowy klient, zła gramatura itp.
// Zapis jak „Na miejscu”: INCO, magazyn INC (Elsterska), wydarzenie z ekranu „Nowe”. Skrót z ikony aplikacji: ./#glos.

import { $, esc, kwotaTxt, liczba, liczbaNaTekst, uuid, toast, bezSkoku, okno } from './util.js';
import * as sync from './sync.js';
import { dane, klient, cenaKlienta, telefonE164 } from './dane.js';
import { ustawienia } from './api.js';
import { analizuj, indeksProduktow } from './glos-analiza.js';
import { zapiszProste } from './nowe.js';
import { poZapisieGlosowym, zGlosu } from './prosty.js';

const KLUCZ = 'or-stoisko-glos';
const FORMY = [['Gotówka', '💵 Gotówka'], ['BLIK', '📱 BLIK'], ['Karta', '💳 Karta'], ['Przelew', '🏦 Przelew / QR'], ['Podzielona', '💵+📱 Gotówka + BLIK']];
const pusty = () => ({ tekst: '', zrodlo: '', u: { produkt: {}, wariant: {}, ilosc: {}, usun: [], forma: '', gotowkaTxt: '', zaplacone: null, klientId: '', bezKlienta: false, nazwa: null, telefon: null } });
let g = (() => { try { return { ...pusty(), ...JSON.parse(localStorage.getItem(KLUCZ) || '{}') }; } catch { return pusty(); } })();
const zachowaj = () => { try { localStorage.setItem(KLUCZ, JSON.stringify(g)); } catch { /* bez znaczenia */ } };

let indeks = null, indeksDla = null;
const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
let rozp = null, slucha = false, chwilowy = '', zapisuje = false;

const wielka = s => String(s || '').replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const stanInc = w => (w && w.stanInc !== undefined && w.stanInc !== null ? w.stanInc : null);

// ───────── analiza → podsumowanie ─────────

function wynik(u0) {
  if (indeksDla !== dane.produkty) { indeks = indeksProduktow(dane.produkty); indeksDla = dane.produkty; }
  const a = analizuj(g.tekst, { produkty: dane.produkty, klienci: dane.klienci, indeks });
  const u = u0 || g.u;
  const blokady = [], uwagi = [];
  // klient
  let k = u.klientId ? klient(u.klientId) : null;
  if (!k && !u.bezKlienta && a.klient?.kandydaci?.length === 1) k = a.klient.kandydaci[0];
  const kandydaciKl = !k && !u.bezKlienta ? (a.klient?.kandydaci || []) : [];
  const nazwa = u.nazwa !== null ? u.nazwa : (k ? k.nazwa : wielka(a.klient?.tekst || ''));
  const telefon = u.telefon !== null ? u.telefon : (a.telefon || k?.telefon || '');
  // pozycje
  const linie = [];
  a.pozycje.forEach(p => {
    if (u.usun.includes(p.klucz)) return;
    const prod = u.produkt[p.klucz] ? dane.produkty.find(x => x.klucz === u.produkt[p.klucz]) : (p.produkty.length === 1 ? p.produkty[0] : null);
    let w = u.wariant[p.klucz] ? dane.cennik.find(c => c.symbol === u.wariant[p.klucz]) : (prod && p.wariant && prod.warianty.includes(p.wariant) ? p.wariant : null);
    if (!w && prod && prod.warianty.length === 1) w = prod.warianty[0];
    const ilosc = u.ilosc[p.klucz] ?? p.ilosc;
    let cenaTxt = '', cena = 0, zrodloCeny = '';
    if (w) {
      if (p.cena !== null) { cena = p.cena; zrodloCeny = 'podana'; }
      else if (a.rabat !== null) { cena = Math.round(w.cena * (1 - a.rabat / 100) * 100) / 100; zrodloCeny = `rabat ${liczbaNaTekst(a.rabat)}%`; }
      else if (k) { cena = cenaKlienta(k, w.symbol, Number(w.cena)); zrodloCeny = Math.abs(cena - w.cena) >= 0.005 ? 'cena klienta' : ''; }
      else cena = Number(w.cena) || 0;
      cenaTxt = a.rabat !== null && p.cena === null ? `${liczbaNaTekst(a.rabat)}%` : liczbaNaTekst(cena);
    }
    const linia = { klucz: p.klucz, p, prod, w, ilosc, cena, cenaTxt, zrodloCeny, wartosc: Math.round(cena * ilosc * 100) / 100 };
    if (!prod) blokady.push(`Który produkt: „${p.fragment}”? Wybierz poniżej.`);
    else if (!w) blokady.push(`${prod.produkt}: ${p.zlyWariant ? `nie ma wariantu ${p.zlyWariant} – ` : ''}wybierz ${/ml/.test(prod.warianty.map(x => x.wariant).join()) ? 'pojemność' : /\d/.test(prod.warianty[0]?.wariant || '') ? 'gramaturę' : 'wariant'}.`);
    else if (stanInc(w) !== null && stanInc(w) < ilosc) uwagi.push(`${w.nazwa}: na stanie INC ${liczbaNaTekst(stanInc(w))} szt.`);
    linie.push(linia);
  });
  if (!linie.length) blokady.unshift(g.tekst.trim() ? 'Nie rozpoznałem żadnego produktu. Powiedz np. „dwie Parica dwanaście”.' : 'Powiedz, co klient kupuje.');
  const razem = Math.round(linie.reduce((s, x) => s + x.wartosc, 0) * 100) / 100;
  // płatność
  const forma = u.forma || a.forma;
  const gotowkaTxt = u.gotowkaTxt !== '' ? u.gotowkaTxt : (a.gotowka !== null ? liczbaNaTekst(a.gotowka) : '');
  const zaplacone = u.zaplacone !== null ? u.zaplacone : (a.zaplacone ?? false);
  if (a.spoza) blokady.push('Produkt spoza cennika: dodaj go w zwykłych krokach – przycisk „Popraw w zwykłych krokach” na dole.');
  if (!forma) blokady.push('Jak klient płaci? Powiedz „gotówka”, „BLIK”, „karta” albo „przelew” – albo dotknij poniżej.');
  if (forma === 'Podzielona') {
    const got = liczba(gotowkaTxt);
    if (!(isFinite(got) && got > 0)) blokady.push('Ile gotówką? Resztę klient zapłaci BLIK-iem.');
    else if (got >= razem && razem > 0) blokady.push(`Gotówka (${kwotaTxt(got)}) musi być mniejsza niż razem (${kwotaTxt(razem)}).`);
  }
  // pozostałe ostrzeżenia
  if (a.rabat !== null) uwagi.push(`Rabat ${liczbaNaTekst(a.rabat)}% na pozycje bez podanej ceny.`);
  a.pozycje.filter(p => p.zlyWariant && (u.wariant[p.klucz])).forEach(p => uwagi.push(`Powiedziano ${p.zlyWariant} – sprawdź wybrany wariant.`));
  if (a.nieznane.length) uwagi.push(`Nie zrozumiałem: „${a.nieznane.join('”, „')}”.`);
  if (telefon && !telefonE164(telefon)) uwagi.push('Numer telefonu wygląda na niepełny.');
  if (!k && nazwa && !kandydaciKl.length) uwagi.push(`Nowy klient „${nazwa}” – sprawdź, czy imię jest w mianowniku.`);
  if (kandydaciKl.length > 1) uwagi.push('Kilku klientów pasuje – wybierz właściwego albo zostaw bez klienta.');
  return { a, linie, razem, forma, gotowkaTxt, zaplacone, k, kandydaciKl, nazwa, telefon, blokady, uwagi };
}

function htmlLinii(x) {
  const { p, prod, w } = x;
  const kandydaci = !prod ? (p.produkty.length ? p.produkty : []).slice(0, 8) : [];
  return `<li class="gl-poz${!prod || !w ? ' gl-brak' : ''}" data-k="${esc(x.klucz)}">
    <div class="gl-poz-gora">
      <div class="gl-poz-nazwa"><b>${esc(prod ? prod.produkt : `„${p.fragment}”`)}</b>${w && w.wariant ? ` <span class="gl-wariant">${esc(w.wariant)}</span>` : ''}
        <small>usłyszane: „${esc(p.fragment)}”${p.iloscDomyslna && !(x.klucz in g.u.ilosc) ? ' · ilość 1 (nie padła)' : ''}</small></div>
      <button type="button" class="gl-usun" data-akcja="usun" aria-label="Usuń pozycję">✕</button>
    </div>
    ${kandydaci.length ? `<div class="gl-chipy">${kandydaci.map(c => `<button type="button" class="gl-chip" data-akcja="produkt" data-v="${esc(c.klucz)}">${esc(c.produkt)}</button>`).join('')}</div>` : ''}
    ${prod && prod.warianty.length > 1 ? `<div class="gl-chipy">${prod.warianty.map(v => {
      const st = stanInc(v);
      return `<button type="button" class="gl-chip${w === v ? ' wybrany' : ''}${st !== null && st <= 0 ? ' gl-chip-brak' : ''}" data-akcja="wariant" data-v="${esc(v.symbol)}" aria-pressed="${w === v}">${esc(v.wariant || v.nazwa)}${st !== null ? `<small>${st > 0 ? `INC ${esc(liczbaNaTekst(st))}` : 'brak'}</small>` : ''}</button>`; }).join('')}</div>` : ''}
    ${w ? `<div class="gl-poz-dol">
      <span class="gl-ilosc"><button type="button" class="pr-okragly" data-akcja="minus" aria-label="Mniej">−</button><b>${esc(liczbaNaTekst(x.ilosc))}</b><button type="button" class="pr-okragly" data-akcja="plus" aria-label="Więcej">+</button></span>
      <span class="gl-cena">${esc(liczbaNaTekst(x.ilosc))} × ${esc(kwotaTxt(x.cena))}${x.zrodloCeny ? ` <small>(${esc(x.zrodloCeny)})</small>` : ''}<br><b>${esc(kwotaTxt(x.wartosc))}</b></span>
    </div>` : ''}
  </li>`;
}

function htmlPodsumowania(r) {
  const u = ustawienia();
  return `
    ${r.blokady.length ? `<div class="gl-blokady" role="alert"><b>Brakuje:</b><ul>${r.blokady.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    ${r.uwagi.length ? `<div class="gl-uwagi"><ul>${r.uwagi.map(b => `<li>⚠︎ ${esc(b)}</li>`).join('')}</ul></div>` : ''}
    ${r.linie.length ? `<ul class="gl-pozycje">${r.linie.map(htmlLinii).join('')}</ul>` : ''}
    <div class="gl-sekcja">
      <h2>Płatność</h2>
      <div class="gl-chipy gl-formy${!r.forma ? ' gl-wymagane' : ''}">${FORMY.map(([f, e]) => `<button type="button" class="gl-chip" data-akcja="forma" data-v="${esc(f)}" aria-pressed="${r.forma === f}">${esc(e)}</button>`).join('')}</div>
      ${r.forma === 'Podzielona' ? `<label class="pr-pole"><span>Gotówką (zł), reszta BLIK</span><input data-pole="gotowka" inputmode="decimal" value="${esc(r.gotowkaTxt)}" placeholder="np. 50" autocomplete="off"></label>` : ''}
      ${['BLIK', 'Przelew', 'Podzielona'].includes(r.forma) ? `<label class="pr-przelacznik"><input type="checkbox" data-pole="zaplacone" ${r.zaplacone ? 'checked' : ''}> Klient już zapłacił${r.forma === 'Podzielona' ? ' (BLIK)' : ''}</label>` : ''}
    </div>
    <div class="gl-sekcja">
      <h2>Klient <small>(nie trzeba)</small></h2>
      ${r.k ? `<p class="gl-klient">✓ <b>${esc(r.k.nazwa)}</b>${r.k.telefon ? ` · ${esc(r.k.telefon)}` : ''} <button type="button" class="link" data-akcja="bez-klienta">zmień</button></p>` : `
        ${r.kandydaciKl.length ? `<div class="gl-chipy">${r.kandydaciKl.map(k => `<button type="button" class="gl-chip" data-akcja="klient" data-v="${esc(k.id)}">${esc(k.nazwa)}${k.telefon ? `<small>${esc(k.telefon)}</small>` : ''}</button>`).join('')}</div>` : ''}
        <div class="spoza-rzad">
          <label class="pr-pole"><span>Imię i nazwisko</span><input data-pole="nazwa" value="${esc(r.nazwa)}" autocomplete="off"></label>
          <label class="pr-pole"><span>Telefon</span><input data-pole="telefon" type="tel" inputmode="tel" value="${esc(r.telefon)}" autocomplete="off"></label>
        </div>`}
    </div>
    <p class="pr-razem">Razem: <b>${esc(kwotaTxt(r.razem))}</b>${r.forma === 'Podzielona' && isFinite(liczba(r.gotowkaTxt)) ? ` · gotówka ${esc(kwotaTxt(liczba(r.gotowkaTxt)))} + BLIK ${esc(kwotaTxt(Math.round((r.razem - liczba(r.gotowkaTxt)) * 100) / 100))}` : ''}</p>
    <div class="gl-zapis">
      <button type="button" class="pr-glowny" data-akcja="zapisz" data-v="" ${r.blokady.length ? 'disabled' : ''}>✓ Zatwierdź i zapisz</button>
      ${r.telefon ? `<button type="button" class="pr-drugi pr-wa" data-akcja="zapisz" data-v="wa" ${r.blokady.length ? 'disabled' : ''}>Zapisz i wyślij WhatsApp</button>
        <button type="button" class="pr-drugi" data-akcja="zapisz" data-v="sms" ${r.blokady.length ? 'disabled' : ''}>Zapisz i wyślij SMS</button>` : ''}
      ${r.linie.some(x => x.w) ? '<button type="button" class="pr-drugi" data-akcja="kroki">Popraw w zwykłych krokach</button>' : ''}
    </div>
    <p class="podpowiedz">🛍️ Na miejscu · INCO · Elsterska${u.wydarzenie ? ` · <b>${esc(u.wydarzenie)}</b>` : ' · bez wydarzenia'} <a href="#nowe">zmień</a></p>`;
}

function render() {
  const r = wynik();
  $('#widok').innerHTML = `<section class="ekran prosty-ekran pr-pelny gl-ekran">
    <h1 class="pr-tytul">🎤 Zamówienie głosowe <small class="gl-beta">eksperyment</small></h1>
    <div class="gl-mowa">
      <textarea id="gl-tekst" data-pole="tekst" rows="3" placeholder="Np. „Dwie Parica dwanaście, Nukini szóstka, BLIK, klient Włodek”" autocomplete="off">${esc(g.tekst)}</textarea>
      <p class="gl-chwilowy" id="gl-chwilowy" ${chwilowy ? '' : 'hidden'}>${esc(chwilowy)}</p>
      <div class="gl-mowa-przyciski">
        ${SR ? `<button type="button" class="gl-mikrofon${slucha ? ' slucha' : ''}" data-akcja="mikrofon" aria-pressed="${slucha}">${slucha ? '■ Stop' : '🎤 Mów'}</button>` : ''}
        ${g.tekst ? '<button type="button" class="drugorzedny" data-akcja="wyczysc">Wyczyść</button><button type="button" class="drugorzedny" data-akcja="zglos" title="Zapisz frazę w rejestrze do poprawy reguł">⚑ Zgłoś frazę</button>' : ''}
      </div>
      <p class="podpowiedz">${SR ? 'Mów po kolei: produkt, gramatura, ilość, płatność, klient. ' : ''}Możesz też dyktować klawiaturą (Wispr Flow albo 🎙 na klawiaturze) – podsumowanie odświeża się samo.</p>
    </div>
    <div id="gl-podsum">${htmlPodsumowania(r)}</div>
  </section>`;
}

function odswiezPodsumowanie() {
  const el = $('#gl-podsum');
  if (el) el.innerHTML = htmlPodsumowania(wynik());
  else render();
}

// ───────── mikrofon (Web Speech API) ─────────

function startMowy() {
  if (!SR) return;
  try {
    rozp = new SR();
    rozp.lang = 'pl-PL'; rozp.continuous = true; rozp.interimResults = true; rozp.maxAlternatives = 1;
    rozp.onresult = e => {
      let fin = '', tmp = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) fin += t; else tmp += t;
      }
      if (fin.trim()) {
        g.tekst = (g.tekst.trim() ? g.tekst.trim().replace(/[,.]?$/, ', ') : '') + fin.trim();
        zachowaj();
        const ta = $('#gl-tekst'); if (ta) ta.value = g.tekst;
        odswiezPodsumowanie();
      }
      chwilowy = tmp;
      const c = $('#gl-chwilowy'); if (c) { c.textContent = tmp; c.hidden = !tmp; }
    };
    rozp.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { slucha = false; toast('Brak dostępu do mikrofonu – zezwól w ustawieniach przeglądarki albo dyktuj klawiaturą.', 'blad', 7000); bezSkoku(render); }
      else if (e.error === 'network') { slucha = false; toast('Rozpoznawanie mowy potrzebuje internetu – dyktuj klawiaturą.', 'blad', 6000); bezSkoku(render); }
    };
    rozp.onend = () => { if (slucha) { try { rozp.start(); } catch { slucha = false; bezSkoku(render); } } else { chwilowy = ''; bezSkoku(render); } };
    rozp.start();
    slucha = true; g.zrodlo = 'mikrofon';
    navigator.vibrate?.(30);
  } catch (err) { slucha = false; toast('Nie udało się włączyć mikrofonu: ' + (err?.message || err), 'blad', 6000); }
}
function stopMowy() { slucha = false; try { rozp?.stop(); } catch { /* już zatrzymane */ } }

// ───────── rejestr fraz (karta GLOS_FRAZY) ─────────
// Zapisywane są frazy, z którymi analiza miała kłopot (blokady, ostrzeżenia, nierozpoznane słowa) albo które trzeba było
// poprawiać ręcznie, porzucone i zgłoszone przyciskiem „⚑”. Służy do stopniowego dopisywania reguł w glos-analiza.js.

function poprawki() {
  const surowe = wynik(pusty().u);
  const frag = k => surowe.a.pozycje.find(p => p.klucz === k)?.fragment || k;
  const u = g.u, l = [];
  Object.entries(u.produkt).forEach(([k, v]) => l.push({ co: 'produkt', fragment: frag(k), wybrano: dane.produkty.find(p => p.klucz === v)?.produkt || v }));
  Object.entries(u.wariant).forEach(([k, v]) => l.push({ co: 'wariant', fragment: frag(k), wybrano: dane.cennik.find(c => c.symbol === v)?.nazwa || v }));
  Object.entries(u.ilosc).forEach(([k, v]) => l.push({ co: 'ilosc', fragment: frag(k), wybrano: v }));
  u.usun.forEach(k => l.push({ co: 'usunieto', fragment: frag(k) }));
  if (u.forma && u.forma !== surowe.forma) l.push({ co: 'platnosc', uslyszano: surowe.forma || '', wybrano: u.forma });
  if (u.klientId) l.push({ co: 'klient', uslyszano: surowe.a.klient?.tekst || '', wybrano: klient(u.klientId)?.nazwa || u.klientId });
  if (u.bezKlienta) l.push({ co: 'klient', uslyszano: surowe.a.klient?.tekst || '', wybrano: '(bez klienta / zmiana)' });
  if (u.nazwa !== null && u.nazwa !== surowe.nazwa) l.push({ co: 'nazwa klienta', uslyszano: surowe.nazwa, wybrano: u.nazwa });
  return { surowe, lista: l };
}

/** Zapis frazy do rejestru (w kolejce – działa też bez internetu). wynikTyp: zapisane | do kroków | porzucone | zgłoszone. */
function zapiszFraze(wynikTyp, { numer = '', uwagi = '' } = {}) {
  if (!String(g.tekst || '').trim()) return;
  const { surowe, lista } = poprawki();
  const problemy = [...surowe.blokady, ...surowe.uwagi].filter(x => !/na stanie INC|^Rabat /.test(x));   // stan i rabat to nie problem z frazą
  if (!problemy.length && !lista.length && wynikTyp === 'zapisane') return;      // poszło gładko – nie zaśmiecamy rejestru
  const t = new Date(); const d = n => String(n).padStart(2, '0');
  const u = ustawienia();
  sync.zapisz([{ karta: 'GLOS_FRAZY', wiersze: [{ id: uuid(), czas: `${t.getFullYear()}-${d(t.getMonth() + 1)}-${d(t.getDate())} ${d(t.getHours())}:${d(t.getMinutes())}`,
    aplikacja: 'stoisko', urzadzenie: [u.kod, u.kto].filter(Boolean).join(' · '), zrodlo: g.zrodlo || 'klawiatura', tekst: g.tekst.trim(),
    problemy: problemy.join(' | '), poprawki: lista.length ? JSON.stringify(lista) : '', wynik: wynikTyp, numer, uwagi, status: 'nowe' }] }]).catch(() => {});
}

// ───────── zapis ─────────

function koszykZ(r) {
  return r.linie.filter(x => x.w).map(x => ({ k: uuid(), symbol: x.w.symbol, nazwa: x.w.nazwa, grupa: x.w.kategoria, jm: x.w.jm || 'szt.', cena_cennik: x.w.cena,
    iloscTxt: liczbaNaTekst(x.ilosc), cenaTxt: x.cenaTxt }));
}
function platnosciZ(r) {
  if (r.forma === 'Podzielona') return [{ forma: 'Gotówka', kwotaTxt: r.gotowkaTxt, zaplacone: true }, { forma: 'BLIK', kwotaTxt: '', zaplacone: r.zaplacone }];
  return [{ forma: r.forma, kwotaTxt: '', zaplacone: r.forma === 'Gotówka' || r.forma === 'Karta' || r.zaplacone }];
}

async function zapisz(kanal, b) {
  if (zapisuje) return;
  const r = wynik();
  if (r.blokady.length) { toast(r.blokady[0], 'blad', 6000); return; }
  if (kanal && !telefonE164(r.telefon)) { toast('Do wysłania wiadomości potrzebny jest poprawny telefon klienta.', 'blad', 6000); return; }
  zapisuje = true; stopMowy();
  b.disabled = true; b.textContent = 'Zapisuję…';
  try {
    const numer = await zapiszProste({ koszyk: koszykZ(r), platnosci: platnosciZ(r), telefon: r.telefon || '', nazwa: r.nazwa || '', magazyn: 'INC', klientId: r.k ? String(r.k.id) : '' });
    zapiszFraze('zapisane', { numer });
    g = pusty(); zachowaj();
    poZapisieGlosowym(numer, kanal);
  } catch (err) {
    toast('Nie udało się zapisać: ' + (err?.message || err), 'blad', 8000);
    b.disabled = false; b.textContent = '✓ Zatwierdź i zapisz';
  } finally { zapisuje = false; }
}

// ───────── zdarzenia ─────────

async function klik(e) {
  const b = e.target.closest('[data-akcja]');
  if (!b) return;
  const { akcja, v } = b.dataset;
  const k = b.closest('[data-k]')?.dataset.k;
  const u = g.u;
  if (akcja === 'mikrofon') { if (slucha) stopMowy(); else startMowy(); bezSkoku(render); return; }
  if (akcja === 'zapisz') { await zapisz(v, b); return; }
  if (akcja === 'kroki') { const r = wynik(); stopMowy(); zapiszFraze('do kroków'); zGlosu({ koszyk: koszykZ(r), forma: r.forma, gotowkaTxt: r.gotowkaTxt, zaplacone: r.zaplacone, telefon: r.telefon || '', nazwa: r.nazwa || '', klientId: r.k ? String(r.k.id) : '' }); g = pusty(); zachowaj(); return; }
  if (akcja === 'zglos') {
    const tak = await okno('Zgłoś frazę do poprawy', `<p>Fraza trafi do rejestru, z którego dopisujemy nowe reguły rozpoznawania.</p>
      <p class="gl-cytat">„${esc(g.tekst.trim())}”</p>
      <label class="pole szeroka"><span class="etykieta">Co poszło nie tak? (nie trzeba)</span><input id="gl-zglos" maxlength="300" placeholder="np. „kroa” to Croa, nie Caneleiro"></label>`,
      [{ etykieta: 'Anuluj', wartosc: false, klasa: 'drugorzedny' }, { etykieta: 'Zgłoś', wartosc: true }]);
    if (!tak) return;
    zapiszFraze('zgłoszone', { uwagi: $('#gl-zglos')?.value || '' });
    toast('Dziękuję – fraza zapisana w rejestrze.', 'ok');
    return;
  }
  if (akcja === 'wyczysc') { stopMowy(); zapiszFraze('porzucone'); g = pusty(); }
  else if (akcja === 'produkt' && k) { u.produkt[k] = v; delete u.wariant[k]; }
  else if (akcja === 'wariant' && k) u.wariant[k] = v;
  else if ((akcja === 'plus' || akcja === 'minus') && k) {
    const x = wynik().linie.find(y => y.klucz === k);
    const n = (x?.ilosc || 1) + (akcja === 'plus' ? 1 : -1);
    if (n <= 0) u.usun.push(k); else u.ilosc[k] = n;
  } else if (akcja === 'usun' && k) u.usun.push(k);
  else if (akcja === 'forma') { u.forma = v; if (v !== 'Podzielona') u.gotowkaTxt = ''; }
  else if (akcja === 'klient') { const kl = klient(v); if (kl) { u.klientId = String(kl.id); u.bezKlienta = false; u.nazwa = null; u.telefon = null; } }
  else if (akcja === 'bez-klienta') { u.klientId = ''; u.bezKlienta = true; u.nazwa = ''; u.telefon = ''; }
  else return;
  zachowaj();
  bezSkoku(render);
}

let zegar = 0;
function wejscie(e) {
  const pole = e.target.dataset.pole;
  if (!pole) return;
  const u = g.u;
  if (pole === 'tekst') {
    g.tekst = e.target.value;
    if (!g.zrodlo) g.zrodlo = 'klawiatura';
    // nowy tekst = nowa analiza; ręczne wybory zostają dla pozycji o tym samym kluczu
    zachowaj();
    clearTimeout(zegar); zegar = setTimeout(odswiezPodsumowanie, 250);
    return;
  }
  if (pole === 'gotowka') { u.gotowkaTxt = e.target.value; zachowaj(); if (e.type === 'change') odswiezPodsumowanie(); return; }
  if (pole === 'zaplacone') { u.zaplacone = e.target.checked; zachowaj(); return; }
  if (pole === 'nazwa' || pole === 'telefon') { u[pole] = e.target.value; u.klientId = ''; zachowaj(); return; }
}

export const ekran = {
  render: () => { render(); if (!g.tekst && !slucha) setTimeout(() => $('#gl-tekst')?.focus(), 50); },
  klik,
  wejscie,
  zmiana: wejscie,
};
// wyjście z ekranu zatrzymuje mikrofon
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#glos')) stopMowy(); });
