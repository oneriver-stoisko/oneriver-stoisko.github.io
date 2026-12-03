// Odczyt danych z zrzutów ekranu aplikacji InPost Mobile („Nadaj przesyłkę” i „Szczegóły przesyłki”)
// oraz z e-nadawcy Poczty Polskiej (formularz przesyłki: adresat, numer nadania).
// Rozpoznawanie tekstu działa w telefonie (Tesseract.js, bez AI i bez opłat); pliki są w ../vendor/ocr
// i pobierają się przy pierwszym użyciu (ok. 6 MB), potem zostają w pamięci urządzenia.

const DOMENY = 'gmail|wp|o2|onet|interia|op|yahoo|hotmail|outlook|icloud|live|tlen|vp|poczta|gazeta|me|proton|protonmail|aol|gmx|mail';

/** Poprawki typowych pomyłek rozpoznawania. */
function poprawEmail(t) {
  // wielkie „I” w adresie e-mail to prawie zawsze odczytane „l” (adresy pisze się małymi literami)
  const s = String(t || '').replace(/\s+/g, '').replace(/I/g, 'l');
  if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(s)) return s.toLowerCase();
  // „@” bywa odczytane jako „Q”, „Qa”, „©”, „G” – szukamy znanej domeny i wstawiamy „@” przed nią
  const m = new RegExp(`^(.+?)(?:Q[ad]|@[ad]|Q|©|@|G|\\(a\\)|a)?((?:${DOMENY})\\.[a-z.]{2,})$`, 'i').exec(s);
  if (m) return (m[1] + '@' + m[2]).toLowerCase();
  // Nieznana domena: ostatnie „q/Q/©” przed „domena.pl” traktujemy jako „@” (do sprawdzenia przez Ciebie)
  const g = /^(.+)[qQ©]([a-z0-9-]+\.[a-z]{2,})$/.exec(s);
  if (g && !s.includes('@')) return (g[1] + '@' + g[2]).toLowerCase();
  return s.toLowerCase();
}

/** Kod paczkomatu: litera O obok cyfry to zero (WAWRO1BAPP → WAWR01BAPP). */
function poprawPaczkomat(t) {
  return String(t || '').toUpperCase().replace(/O(?=\d)|(?<=\d)O/g, '0');
}

/** Możliwe odczyty kodu paczkomatu (np. „JGOO03M” → JGO03M): podwójna litera, O↔0 – do sprawdzenia w InPost. */
export function wariantyPaczkomatu(kod) {
  const k = String(kod || '').toUpperCase();
  const w = new Set([k]);
  for (let i = 1; i < k.length; i++) if (k[i] === k[i - 1]) w.add(k.slice(0, i) + k.slice(i + 1));
  [...w].forEach(x => { for (let i = 3; i < x.length; i++) if (/[O0]/.test(x[i])) w.add(x.slice(0, i) + (x[i] === 'O' ? '0' : 'O') + x.slice(i + 1)); });
  return [...w].filter(x => /^[A-Z]{3}[A-Z0-9]{2,9}$/.test(x)).slice(0, 8);
}

const tylkoCyfry = t => String(t || '').replace(/\D/g, '');

/**
 * Z tekstu rozpoznanego z jednego lub kilku zrzutów wyciąga: imię, nazwisko, telefon, e-mail, paczkomat (kod + adres),
 * numer przesyłki (24 cyfry) i kod nadania (9 cyfr). Czego nie znajdzie – zostawia puste.
 */
export function rozbierzTekst(tekst) {
  // ramki pól z aplikacji („—Imię*”, „| daniel…”) bywają odczytane jako znaki na początku linii – odcinamy je
  const linie = String(tekst || '').split(/\r?\n/).map(l => l.trim().replace(/^[^\p{L}\d+@]+/u, '').trim()).filter(Boolean);
  if (czyPoczta(linie)) return rozbierzPoczte(linie);
  const po = etykieta => {
    // najpierw linia, która jest samą etykietą (np. „Adres e-mail*”), potem dowolna zawierająca etykietę
    let i = linie.findIndex(l => etykieta.test(l) && l.replace(etykieta, '').replace(/[*:\s]/g, '') === '');
    if (i < 0) i = linie.findIndex(l => etykieta.test(l));
    return i >= 0 ? linie[i + 1] || '' : '';
  };
  const w = { imie: '', nazwisko: '', nazwa: '', telefon: '', email: '', paczkomat: '', adres: '', nrPrzesylki: '', kodNadania: '', kraj: '', miedzynarodowa: false };

  w.imie = po(/^imi[eę]\*?$/i).replace(/[^\p{L}\s-]/gu, '').trim();
  w.nazwisko = po(/^nazwisko\*?$/i).replace(/[^\p{L}\s-]/gu, '').trim();
  if (!w.imie && !w.nazwisko) {
    const odb = po(/^odbiorca\b/i);                 // „Szczegóły przesyłki”: ODBIORCA ROZMIAR / Jarosław Koch Mini
    if (odb) w.nazwa = odb.replace(/\s+(mini|gabaryt\s*[abc]|[abc]|mał[ya]|średni[a]?|duż[ya]|small|medium|large)$/i, '').trim();
  }
  if (!w.nazwa) w.nazwa = [w.imie, w.nazwisko].filter(Boolean).join(' ');
  // klienci często wpisują małymi literami – „daniel gasiorek” → „Daniel Gasiorek”
  w.nazwa = w.nazwa.replace(/(^|[\s-])(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase());

  // InPost International: „Prefiks / +33 v 7 82 05 48 85” – numer zagraniczny z kierunkowym
  const zPref = linie.find(l => /^\+\s?(\d{1,3})\b/.test(l) && !/^\+\s?48\b/.test(l));
  const tel = zPref ? '' : linie.find(l => /\+?48\D{0,4}\d{3}\D?\d{3}\D?\d{3}/.test(l)) || po(/numer telefonu/i);
  if (zPref) {
    const pref = /^\+\s?(\d{1,3})\b/.exec(zPref)[1];
    let reszta = tylkoCyfry(zPref.replace(/^\+\s?\d{1,3}\b/, ''));
    if (reszta.length < 6) reszta = tylkoCyfry(linie[linie.indexOf(zPref) + 1] || '');
    if (reszta.length >= 6 && reszta.length <= 12) { w.telefon = '+' + pref + reszta.replace(/^0/, ''); w.miedzynarodowa = true; }
  } else if (tel) {
    const m = /(\d{3})\D?(\d{3})\D?(\d{3})(?!.*\d{3}\D?\d{3})/.exec(tel.replace(/^\D*\+?48/, ''));
    if (m) w.telefon = m[1] + m[2] + m[3];
  }
  // e-mail: linia z „@” (albo jego typowymi pomyłkami), linia po etykiecie „Adres e-mail” (bywa „e-malil”),
  // albo linia kończąca się znaną domeną (gdy „@” odczytano jako „a”: daniel.gasiorekayahoo.co.uk)
  const em = linie.find(l => /[@Q©]\s*a?\s*(?:[a-z]+\.)?[a-z]+\.[a-z]{2,}/i.test(l) && !/http/i.test(l)) || po(/adres\s*e-?\s*ma/i)
    || linie.find(l => new RegExp(`^\\S+(?:${DOMENY})\\.[a-z.]{2,}$`, 'i').test(l) && !/http|www/i.test(l)) || '';
  if (em) w.email = poprawEmail(em.split(/\s+/).find(x => /\.[a-z]{2,}$/i.test(x)) || em);
  if (!/@/.test(w.email)) w.email = '';               // nie udało się odczytać adresu – lepiej puste niż błędne

  // paczkomat: linia z kodem (np. WAW01M, WAWR01BAPP) i „Zmień”, potem ulica i kod pocztowy
  const iP = linie.findIndex(l => /^[A-Z0-9O]{5,12}\b/.test(l) && /zmie[nń]|>|→/i.test(l));
  const iP2 = iP >= 0 ? iP : linie.findIndex(l => /^[A-Z]{3}[A-Z0-9O]{2,9}$/.test(l) && /\d|O/.test(l.slice(3)));
  if (iP2 >= 0) {
    w.paczkomat = poprawPaczkomat(/^[A-Z0-9O]{5,12}/.exec(linie[iP2])[0]);
    const adres = [];
    for (let i = iP2 + 1; i < linie.length && adres.length < 2; i++) {
      if (/do zap[łl]aty|dalej|zł/i.test(linie[i])) break;
      adres.push(linie[i]);
    }
    w.adres = adres.join(', ').replace(/\s+PL$/, '');
    // kraj na końcu adresu (np. „65-400 ARGELES GAZOST FR”) albo w kodzie punktu (FR004437)
    const kraj = (/\s([A-Z]{2})$/.exec(adres[adres.length - 1] || '') || [])[1] || (/^([A-Z]{2})\d{4,}$/.exec(w.paczkomat) || [])[1] || '';
    if (kraj && kraj !== 'PL') { w.kraj = kraj; w.miedzynarodowa = true; }
  }

  const nr = linie.map(tylkoCyfry).find(c => c.length === 24);
  if (nr) w.nrPrzesylki = nr;
  const iKod = linie.findIndex(l => /kod nadania/i.test(l));
  if (iKod >= 0) {
    const c = tylkoCyfry(linie[iKod + 1]);
    if (c.length >= 6 && c.length <= 12) w.kodNadania = c;
  }
  return w;
}

// ───────────── Poczta Polska (e-nadawca) ─────────────

const NR_PP = /\b([A-Z]{2})\s?([0-9OoIlSB]{9})\s?PL\b/;
const NR_PX = /\b(P[A-Z])\s?([0-9OoIlSB]{10})\b/;              // Pocztex, np. PX7761103208
const czyPoczta = linie => linie.some(l => (NR_PP.test(l) || NR_PX.test(l)) && /\d{6}/.test(l.replace(/[OoIlSB]/g, '0')))
  || (linie.some(l => /\badresat\b/i.test(l)) && linie.some(l => /kod pocztowy/i.test(l)))
  || linie.some(l => /\bpocztex\b|numer nadania/i.test(l)) && linie.some(l => /kod pocztowy/i.test(l));

let kraje = null;
/** [nazwa po polsku, kod ISO] – najdłuższe nazwy najpierw (np. „Stany Zjednoczone” przed „Stany”). */
function listaKrajow() {
  if (kraje) return kraje;
  kraje = [];
  try {
    const dn = new Intl.DisplayNames(['pl'], { type: 'region' });
    const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const a of L) for (const b of L) { const n = dn.of(a + b); if (n && n !== a + b) kraje.push([n, a + b]); }
  } catch { /* stara przeglądarka – kraj zostanie tekstem */ }
  kraje.push(['Wielka Brytania', 'GB'], ['Stany Zjednoczone Ameryki', 'US'], ['Polska', 'PL']);
  kraje.sort((x, y) => y[0].length - x[0].length);
  return kraje;
}
function kraj(t) {
  const n = String(t || '').toLowerCase();
  const k = listaKrajow().find(([nazwa]) => n.startsWith(nazwa.toLowerCase()));
  return k ? { nazwa: k[0], kod: k[1] } : null;
}

// e-nadawca to strona z dwiema kolumnami – rozpoznany wiersz bywa sklejony z prawą kolumną; odcinamy ją
const PRAWA = /\s+(?:\S{1,2}\s+)?(?:Potwierdz|Zadeklar|Zwro[tł]|Usług|Traktow|Spos[oó]b|Informac|Kody\b|Instrukc|Atrybut|Numer nad|Cena\b|Masa\b|Kategor|Ekonom|Priorytet|L[aą]dowo|Poste|Zapisz|Uwagi|Dodatkowy|Deklarac|Pobrani|Kwota pobr|Numer rachunku|Tytu[łl] pobr|Serwis|Format\b|Miejsce nad|Opcje odb|Koperta|Godzina|Warto[śs][ćc]|Ostro[żz]nie|Ubezpiecz|Podpaczki|Zam[óo]w kur|Telefon kom|Skrytka)/i;
const lewa = t => String(t || '').split(PRAWA)[0].replace(/^(?:[x×|>]\s+)+/i, '').replace(/(\s+(?:[^\p{L}\d\s]+|[vVmMaO]))+$/u, '').trim();

function rozbierzPoczte(linie) {
  const w = { imie: '', nazwisko: '', nazwa: '', telefon: '', email: '', paczkomat: '', adres: '', nrPrzesylki: '', kodNadania: '', kraj: '', krajNazwa: '',
    miedzynarodowa: false, poczta: true, pobranie: 0, oplacaOdbiorca: false, usluga: '' };
  const i = re => linie.findIndex(l => re.test(l));
  const nastepna = re => { const k = i(re); return k >= 0 ? linie[k + 1] || '' : ''; };

  const nr = linie.map(l => NR_PP.exec(l)).find(Boolean);
  const cyfryNr = t => t.replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
  if (nr) w.nrPrzesylki = nr[1] + cyfryNr(nr[2]) + 'PL';
  else { const px = linie.map(l => NR_PX.exec(l)).find(m => m && /\d{7}/.test(cyfryNr(m[2]))); if (px) w.nrPrzesylki = px[1] + cyfryNr(px[2]); }
  const usl = lewa(nastepna(/^us[łl]uga\b/i)).split(/\s+(?:[vV©|]|O\b)/)[0].trim();
  if (/pocztex|paczka|list|kurier/i.test(usl)) w.usluga = usl;
  // pobranie: kwota pod etykietą „Kwota pobrania”; „Przesyłkę opłaci …” pojawia się tylko przy zaznaczonym „Przesyłkę opłaca odbiorca”
  const iPob = linie.findIndex(l => /kwota pobrania/i.test(l));
  if (iPob >= 0) for (let k = iPob; k < Math.min(linie.length, iPob + 3); k++) {
    const m = /(?:^|\s)(\d{1,6}(?:[ ]\d{3})*[.,]\d{2})(?:\s|$)/.exec(k === iPob ? linie[k].split(/kwota pobrania/i)[1] || '' : linie[k]);
    if (m) { w.pobranie = Number(m[1].replace(/\s/g, '').replace(',', '.')); break; }
  }
  w.oplacaOdbiorca = linie.some(l => /przesy[łl]k[ęe] op[łl]aci\b|adresat indywidualny|adresat umowny/i.test(l));

  const kr = kraj(lewa(nastepna(/^kraj\b/i)));
  if (kr) { w.krajNazwa = kr.nazwa; w.kraj = kr.kod; w.miedzynarodowa = kr.kod !== 'PL'; }

  w.nazwa = lewa(nastepna(/^nazwisko(?!.*\bcd\b)/i)).replace(/[^\p{L}\s.'-]/gu, ' ').replace(/\s+/g, ' ').trim();

  const ulica = lewa(nastepna(/^u[l1i|]?[il1]?ca\b/i));
  const dom = /^([0-9][0-9A-Za-z-]*)\s*(?:\/\s*([0-9][0-9A-Za-z-]*))?/.exec(lewa(nastepna(/^numer domu/i)).replace(/^\D+(?=\d)/, '')) || [];
  const iKod = i(/kod pocztowy/i);
  let miasto = '';
  if (iKod >= 0) for (let k = iKod + 1; k < Math.min(linie.length, iKod + 4); k++) {
    const t = lewa(linie[k]);
    if (/\d/.test(t) && /\p{L}{3}/u.test(t)) { miasto = t; break; }
  }
  const linia1 = [ulica, dom[1] ? dom[1] + (dom[2] ? '/' + dom[2] : '') : ''].filter(Boolean).join(' ');
  w.adres = [linia1, miasto, w.miedzynarodowa ? w.krajNazwa : ''].filter(Boolean).join(', ');

  const iAdr = Math.max(0, i(/^adresat\b/i));
  const tel = linie.slice(iAdr).find(l => /\+\s?\d{1,3}\b/.test(l));
  if (!tel) {
    const iTel = linie.findIndex(l => /^telefon/i.test(l));
    const m = iTel >= 0 ? /^\+?[\d ]{9,15}/.exec((linie[iTel + 1] || '').trim()) : null;
    const c = m ? tylkoCyfry(m[0]) : '';
    if (c.length === 9) w.telefon = c;
    else if (c.length === 11 && c.startsWith('48')) w.telefon = c.slice(2);
  }
  if (tel) {
    const m = /\+\s?(\d{1,3})\b(.*)$/.exec(tel);
    // „+44 ▾ 07761 896488” – strzałka listy krajów bywa odczytana jako cyfra; odrzucamy pojedyncze znaki przed numerem
    const tokeny = lewa(m[2]).split(/\s+/).filter(t => /\d/.test(t));
    while (tokeny.length > 1 && tokeny[0].length === 1) tokeny.shift();
    let reszta = tylkoCyfry(tokeny.join('')).slice(0, 13);
    if (reszta.length < 6) reszta = tylkoCyfry(linie[linie.indexOf(tel) + 1] || '').slice(0, 13);
    if (m[1] === '48') { if (reszta.length >= 9) w.telefon = reszta.slice(-9); }
    else if (reszta.length >= 6) w.telefon = '+' + m[1] + reszta.replace(/^0/, '');
  }

  const em = lewa(nastepna(/^e-?mail\b/i)).split(/\s+/)[0] || linie.find(l => /[@Q©]\s*a?\s*(?:[a-z]+\.)?[a-z]+\.[a-z]{2,}/i.test(l) && !/http/i.test(l)) || '';
  if (em) w.email = poprawEmail(em.split(/\s+/).find(x => /\.[a-z]{2,}$/i.test(x)) || em);
  if (!/@/.test(w.email)) w.email = '';
  return w;
}

/**
 * Przygotowanie zrzutu: szarość, a ciemny motyw (jasny tekst na ciemnym tle – np. InPost w trybie ciemnym) odwracamy
 * na ciemny tekst na jasnym tle – tak rozpoznawanie myli się dużo rzadziej (zwłaszcza „@”, imię, nazwisko).
 * Małe zrzuty (np. z komputera) dodatkowo powiększamy.
 */
async function przygotuj(plik) {
  try {
    const bmp = await createImageBitmap(plik);
    const skala = bmp.width >= 1000 ? 1 : Math.min(3, 2200 / bmp.width);
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * skala); c.height = Math.round(bmp.height * skala);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const obraz = ctx.getImageData(0, 0, c.width, c.height);
    const d = obraz.data;
    let suma = 0;
    for (let i = 0; i < d.length; i += 4) suma += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const ciemny = suma / (d.length / 4) < 110;
    for (let i = 0; i < d.length; i += 4) {
      let y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (ciemny) y = 255 - y;
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    ctx.putImageData(obraz, 0, 0);
    return await new Promise(ok => c.toBlob(b => ok(b || plik), 'image/png'));
  } catch { return plik; }
}

let pracownik = null;

/** Rozpoznaje tekst ze zdjęć (File/Blob). postep(0–1, opis) pokazuje postęp. */
export async function rozpoznaj(pliki, postep = () => {}) {
  if (!window.Tesseract) {
    postep(0, 'Wczytuję rozpoznawanie tekstu (pierwszy raz ok. 6 MB)…');
    await new Promise((ok, blad) => {
      const s = document.createElement('script');
      s.src = new URL('../vendor/ocr/tesseract.min.js', import.meta.url).href;
      s.onload = ok;
      s.onerror = () => blad(new Error('Nie udało się wczytać rozpoznawania tekstu – sprawdź internet.'));
      document.head.append(s);
    });
  }
  if (!pracownik) {
    const baza = new URL('../vendor/ocr/', import.meta.url).href;
    pracownik = await window.Tesseract.createWorker('pol', 1, {
      workerPath: baza + 'worker.min.js', corePath: baza, langPath: baza, gzip: true,
      logger: m => { if (m.status === 'recognizing text') postep(m.progress, 'Odczytuję zrzut…'); },
    });
  }
  const teksty = [];
  for (let i = 0; i < pliki.length; i++) {
    postep(0, `Odczytuję zrzut ${i + 1} z ${pliki.length}…`);
    const { data } = await pracownik.recognize(await przygotuj(pliki[i]));
    teksty.push(data.text);
  }
  return { tekst: teksty.join('\n'), dane: rozbierzTekst(teksty.join('\n')) };
}
