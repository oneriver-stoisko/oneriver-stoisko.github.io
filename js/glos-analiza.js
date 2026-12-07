// Analiza zamówienia podyktowanego głosem (reguły, bez AI) – „Na miejscu”.
// Wejście: tekst z mikrofonu (Web Speech) albo z dyktowania klawiatury (Wispr Flow, 🎙 na klawiaturze).
// Rozpoznaje: produkty (luźne dopasowanie nazw, także przekręcone przez rozpoznawanie mowy), gramatury / pojemności /
// rozmiary, ilości (cyfry i słownie: „dwie”, „dwanaście”, „szóstka”, „dwadzieścia cztery”), cenę za sztukę („za 100 zł”),
// rabat („rabat 10 procent”), płatność (gotówka, BLIK, karta, przelew / QR, „50 gotówką, reszta BLIK”), „zapłacone”,
// klienta („klient Włodek”, „dla pani Anny”) i telefon (9 cyfr). Zwraca szkic z pozycjami i listą tego, czego nie zrozumiała.
// Moduł bez DOM – testowany w Node.

export const normalizuj = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');

/** Klucz „fonetyczny”: łączy warianty zapisu z rozpoznawania mowy (Yawanawa ~ jawanawa, Parica ~ parika, Veia ~ wieja). */
export function fonetycznie(s) {
  return normalizuj(s).replace(/[^a-z0-9]/g, '')
    .replace(/ch/g, 'h').replace(/qu/g, 'k').replace(/c/g, 'k').replace(/kk/g, 'k')
    .replace(/[yj]/g, 'i').replace(/v/g, 'w').replace(/x/g, 'ks').replace(/ph/g, 'f')
    .replace(/(.)\1+/g, '$1');
}

function lev(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}

const rdzen = s => s.replace(/[aeiou]+$/, '');
/** Na ile słowo z mowy pasuje do słowa z nazwy produktu: 0 = wcale, więcej = lepiej (dokładne > odmiana > literówka). */
function podobienstwo(a, b) {
  if (!a || !b) return 0;
  if (a === b) return b.length;
  const m = Math.min(a.length, b.length);
  if (m < 3) return 0;
  const ra = rdzen(a), rb = rdzen(b);
  if (ra.length >= 4 && ra === rb) return b.length - 0.5;                       // odmiana: paricy ~ parica
  if (m >= 4 && (a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 3) return b.length - 1;
  const l = lev(a, b);
  if ((m >= 4 && l <= 1) || (m >= 7 && l <= 2)) return b.length - 1.5 * l;
  if (ra.length >= 5 && lev(ra, rb) <= 1) return b.length - 2;
  return 0;
}
const podobne = (a, b) => podobienstwo(a, b) > 0;

// ───────── liczebniki ─────────
const JEDNOSTKI = { zero: 0, jeden: 1, jedna: 1, jedno: 1, jednego: 1, jedynka: 1, dwa: 2, dwie: 2, dwoch: 2, dwu: 2, trzy: 3, trzech: 3, cztery: 4, czterech: 4,
  piec: 5, pieciu: 5, szesc: 6, szesciu: 6, siedem: 7, siedmiu: 7, osiem: 8, osmiu: 8, dziewiec: 9, dziewieciu: 9 };
const NASTKI = { dziesiec: 10, dziesieciu: 10, jedenascie: 11, dwanascie: 12, dwunastu: 12, trzynascie: 13, czternascie: 14, pietnascie: 15, pietnastu: 15,
  szesnascie: 16, siedemnascie: 17, osiemnascie: 18, dziewietnascie: 19 };
const DZIESIATKI = { dwadziescia: 20, dwudziestu: 20, trzydziesci: 30, czterdziesci: 40, piecdziesiat: 50, szescdziesiat: 60, siedemdziesiat: 70,
  osiemdziesiat: 80, dziewiecdziesiat: 90 };
const SETKI = { sto: 100, stu: 100, dwiescie: 200, trzysta: 300, czterysta: 400, piecset: 500, szescset: 600, siedemset: 700, osiemset: 800, dziewiecset: 900 };
// potocznie: „szóstka”, „dwunastka”, „dwudziestka czwórka”
const POTOCZNE = [[/^jedyn(k[aeiou]|ce)$/, 1], [/^dw(oj|ój)k[aeiou]$/, 2], [/^troj(k[aeiou]|ce)$/, 3], [/^czwor(k[aeiou]|ce)$/, 4], [/^piat(k[aeiou]|ce)$/, 5],
  [/^szost(k[aeiou]|ce)$/, 6], [/^dziesiat(k[aeiou]|ce)$/, 10], [/^dwunast(k[aeiou]|ce)$/, 12], [/^dwudziest(k[aeiou]|ce)$/, 20], [/^setk[aeiou]$/, 100]];

function liczebnik(w) {
  if (w in JEDNOSTKI) return { v: JEDNOSTKI[w], rz: 1 };
  if (w in NASTKI) return { v: NASTKI[w], rz: 2 };
  if (w in DZIESIATKI) return { v: DZIESIATKI[w], rz: 10 };
  if (w in SETKI) return { v: SETKI[w], rz: 100 };
  if (w === 'tysiac') return { v: 1000, rz: 1000 };
  for (const [re, v] of POTOCZNE) if (re.test(w)) return { v, rz: v >= 20 ? 10 : v >= 10 ? 2 : 1 };
  return null;
}

// ───────── słowa kluczowe ─────────
const JEDN_G = /^(g|gr|gram|gramy|gramow|grama|gramach|gramowa|gramowe|gramowy|gramowej)$/;
const JEDN_ML = /^(ml|mililitr|mililitry|mililitrow|mililitra|mililitrowa|mililitrowe)$/;
const SZT = /^(szt|sztuka|sztuki|sztuk|sztuke|opakowanie|opakowania|opakowan|paczka|paczki|paczek)$/;
const RAZY = /^(razy|x)$/;
const ZL = /^(zl|zloty|zlote|zlotych|zlotego|pln|zeta|ziko)$/;
const CENA_PRZED = /^(za|po|cena|cene|kosztuje)$/;
const RABAT = /^(rabat|rabatem|rabatu|znizka|znizki|znizke|znizka|upust|upustem|upustu)$/;
const PROCENT = /^(procent|procenty|procentow|procentowy|procentowa|%)$/;
const KLIENT = /^(klient|klienta|klientka|klientki|dla|pan|pani|pana|kupujacy|kupujaca|nazwisko)$/;
const TELEFON = /^(telefon|telefonu|tel|numer|nr|komorka)$/;
const ZAPLACONE = /^(zaplacone|zaplacil|zaplacila|zaplacili|oplacone|oplacil|oplacila|zaplacony|oplacony)$/;
const POZNIEJ = /^(pozniej|potem|jutro|przelewem_pozniej)$/;
const RESZTA = /^(reszta|reszte|resztka|pozostale|reszty)$/;
const FORMY = [[/^(gotowka|gotowke|gotowki|gotowkowo|gotowa|cash|kesz|gotowka)$/, 'Gotówka'], [/^(blik|blikiem|blika|bliku|blick|blikem)$/, 'BLIK'],
  [/^(karta|karte|karty|kartka|kartke|terminal|terminalem|zblizeniowo|platnicza|platnicze)$/, 'Karta'], [/^(przelew|przelewem|przelewu|qr|kod_qr|kodem|revolut|revolutem)$/, 'Przelew']];
const PLATNOSC = /^(platnosc|platnosci|placi|placa|zaplaci|zaplaca|platne|platny|forma|podzielona|podzielony|mieszana|mieszany|dzielona)$/;
const SPOZA = /^(spoza|poza)$/;
const POMIN_KLIENT = new Set(['nazywa', 'nazywam', 'nazwie', 'imie', 'imieniu', 'sie', 'to', 'jest', 'o', 'nazwisku']);
const WYPELNIACZE = new Set(['i', 'oraz', 'a', 'do', 'tego', 'jeszcze', 'poprosze', 'prosze', 'na', 'miejscu', 'z', 'w', 'to', 'tak', 'ten', 'ta', 'te', 'tez',
  'plus', 'takze', 'dodaj', 'dodac', 'dodatkowo', 'rape', 'rap', 'rappe', 'rapé', 'zamowienie', 'zamowienia', 'sprzedaz', 'sprzedalem', 'sprzedalam', 'bierze', 'wzial', 'wziela',
  'kupil', 'kupila', 'kupuje', 'chce', 'chcial', 'chciala', 'chcialby', 'chcialaby', 'mam', 'ma', 'jest', 'bylo', 'byl', 'byla', 'no', 'yyy', 'eee', 'hmm', 'ok', 'okej',
  'dobra', 'dobrze', 'wiec', 'czyli', 'tam', 'tu', 'sie', 'mu', 'jej', 'jemu', 'go', 'od', 'przez', 'u', 'o', 'nas', 'mnie', 'tylko', 'jedna_sztuka', 'by', 'bedzie',
  'produkt', 'produkty', 'produktu', 'kazdy', 'kazda', 'kazdego', 'tej', 'tego', 'calosc', 'calosci', 'wszystko', 'razem', 'suma', 'koniec', 'dzieki', 'dziekuje', 'potwierdzam', 'wariant', 'wersja',
  'wersji', 'opakowaniu', 'sloiczek', 'sloiczku', 'rozmiar', 'rozmiarze', 'kolor', 'paragon', 'bez', 'nie', 'ze', 'jako', 'reszta']);
const ROZMIARY = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
const SLOWA_NAZW_POMIJANE = new Set(['rape', 'de', 'do', 'da', 'z', 'i', 'o', 'the', 'la', 'el']);

/** Tekst → żetony: { t: 'liczba', v } | { t: 'slowo', w, s (fonetycznie), surowe } | { t: 'sep' }. Telefon wycinany wcześniej. */
function zetony(tekst) {
  let s = normalizuj(tekst)
    .replace(/(\d)\s*%/g, '$1 procent').replace(/%/g, ' procent ')
    .replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2')            // 100,50 → 100.50
    .replace(/(\d)\s*(g|gr|ml|zl|szt|x)\b/g, '$1 $2')       // 12g → 12 g
    .replace(/\bx\s*(\d)/g, 'x $1')
    .replace(/kod qr/g, 'kod_qr')
    .replace(/[;:!?\n\r]+/g, ' , ').replace(/(\D)\.(?=\s|$)/g, '$1 , ').replace(/,(?!\d)/g, ' , ');
  const surowe = s.split(/\s+/).filter(Boolean);
  const wynik = [];
  for (let i = 0; i < surowe.length; i++) {
    const w = surowe[i];
    if (w === ',') { if (wynik.length && wynik[wynik.length - 1].t !== 'sep') wynik.push({ t: 'sep' }); continue; }
    if (/^\d+(\.\d+)?$/.test(w)) { wynik.push({ t: 'liczba', v: Number(w), surowe: w }); continue; }
    const l = liczebnik(w);
    if (l) {
      // składanie: „dwadzieścia cztery”, „sto pięćdziesiąt”, „dwudziestka czwórka”
      let v = l.v, rz = l.rz, txt = w;
      while (i + 1 < surowe.length) {
        const n = liczebnik(surowe[i + 1]);
        if (!n || n.rz >= rz || (rz === 2) || (n.rz === 2 && rz < 100)) break;
        v += n.v; rz = n.rz; txt += ' ' + surowe[++i];
      }
      wynik.push({ t: 'liczba', v, surowe: txt, slownie: true });
      continue;
    }
    const czysty = w.replace(/[^a-z0-9_%-]/g, '');
    if (!czysty) continue;
    wynik.push({ t: 'slowo', w: czysty.replace(/-/g, ''), s: fonetycznie(czysty), surowe: czysty });
  }
  return wynik;
}

const wartoscWariantu = w => {
  const t = String(w || '').trim();
  const n = /^(\d+(?:[.,]\d+)?)\s*(g|ml|kg|cm|szt)?$/i.exec(t);
  if (n) return { v: Number(n[1].replace(',', '.')), j: (n[2] || '').toLowerCase() };
  const r = ROZMIARY.indexOf(t.toUpperCase());
  return r >= 0 ? { rozmiar: t.toUpperCase() } : null;
};

/** Indeks produktów do dopasowania: słowa nazwy (bez „Rape”, „de”…) w zapisie fonetycznym + cała nazwa sklejona. */
export function indeksProduktow(produkty) {
  return produkty.map(p => {
    const czyste = normalizuj(p.produkt).replace(/#\s*\d+/g, ' ').replace(/[:–-]/g, '').split(/[^a-z0-9]+/).filter(Boolean).filter(w => !/\d/.test(w));
    const slowa = czyste.filter(w => !SLOWA_NAZW_POMIJANE.has(w)).map(fonetycznie).filter(w => w.length >= 2);
    const pelny = fonetycznie(czyste.filter(w => w !== 'rape').join(''));      // „Veia de Paje: Fulni-o” → weiadepaiefulnio
    const numer = /#\s*(\d+)/.exec(p.produkt)?.[1] || '';
    return { p, slowa, pelny, numer, dl: slowa.join('').length };
  }).filter(x => x.slowa.length || x.numer);
}

/** Słowa kluczowe (płatność, klient, telefon, jednostki…) nigdy nie zaczynają nazwy produktu. */
const kluczowe = w => KLIENT.test(w) || TELEFON.test(w) || PLATNOSC.test(w) || ZAPLACONE.test(w) || POZNIEJ.test(w) || RABAT.test(w) || PROCENT.test(w)
  || RESZTA.test(w) || SZT.test(w) || RAZY.test(w) || ZL.test(w) || CENA_PRZED.test(w) || JEDN_G.test(w) || JEDN_ML.test(w) || SPOZA.test(w)
  || FORMY.some(([re]) => re.test(w)) || POMIN_KLIENT.has(w);
const slowoNazwy = tok => tok?.t === 'slowo' && !kluczowe(tok.w);

/** Pierwsza liczba (gramatura) w 3 żetonach za dopasowaniem i czy padła jednostka. */
function liczbaZa(z, j) {
  for (let k = j; k < j + 3 && k < z.length; k++) {
    if (z[k].t === 'liczba') { const n = z[k + 1]; return { v: z[k].v, jedn: n?.t === 'slowo' ? (JEDN_G.test(n.w) ? 'g' : JEDN_ML.test(n.w) ? 'ml' : '') : '' }; }
    if (z[k].t === 'sep' || (z[k].t === 'slowo' && !WYPELNIACZE.has(z[k].w))) return null;
  }
  return null;
}

/** Najlepsze dopasowanie produktu zaczynające się od żetonu i; zwraca { kandydaci, koniec, wynik } albo null. */
function dopasuj(z, i, indeks) {
  if (z[i]?.t !== 'slowo' || WYPELNIACZE.has(z[i].w) || kluczowe(z[i].w) || z[i].s.length < 3) return null;
  let najlepsze = [], najWynik = 0, najKoniec = i;
  const rozwaz = (x, wynik, j) => {
    // gramatura tuż za nazwą: produkt, który ma taki wariant, wygrywa (np. „Yawanawa 24 g” = rapé, nie koszulka „Yawanaw”)
    const l = liczbaZa(z, j);
    if (l) {
      if (wariantO(x.p, l.v, l.jedn)) wynik += 3;
      else if (l.jedn) wynik -= 3;
    }
    if (wynik > najWynik + 0.01) { najWynik = wynik; najlepsze = [x]; najKoniec = j; }
    else if (Math.abs(wynik - najWynik) <= 0.01 && wynik > 0) {
      if (j > najKoniec) { najlepsze = [x]; najKoniec = j; }
      else if (j === najKoniec && !najlepsze.includes(x)) najlepsze.push(x);
    }
  };
  for (const x of indeks) {
    const T = x.slowa;
    // a) słowo po słowie (z odmianą, literówkami, pominiętym słowem nazwy i rozbitym słowem „jawa nawa” → yawanawa)
    let najX = -Infinity, koniecX = i;
    for (let start = 0; start < T.length; start++) {
      const sklejone2 = slowoNazwy(z[i + 1]) ? z[i].s + z[i + 1].s : '';
      if (!podobne(z[i].s, T[start]) && !(sklejone2 && podobne(sklejone2, T[start]))) continue;
      let j = i, t = start, wynik = 0;
      while (j < z.length && t < T.length && z[j].t === 'slowo') {
        const s2 = slowoNazwy(z[j + 1]) ? z[j].s + z[j + 1].s : '';
        const s3 = s2 && slowoNazwy(z[j + 2]) ? s2 + z[j + 2].s : '';
        const p1 = podobienstwo(z[j].s, T[t]), p2 = s2 ? podobienstwo(s2, T[t]) : 0, p3 = s3 ? podobienstwo(s3, T[t]) : 0;
        if (p3 > Math.max(p1, p2)) { wynik += p3; j += 3; t++; }
        else if (p2 > p1) { wynik += p2; j += 2; t++; }
        else if (p1) { wynik += p1; j++; t++; }
        else if (SLOWA_NAZW_POMIJANE.has(z[j].w)) j++;
        else if (t + 1 < T.length && podobienstwo(z[j].s, T[t + 1])) { wynik -= 1; t++; }                               // pominięte słowo nazwy: „veia fulnio”
        else break;
      }
      if (start === 0 && t === T.length) wynik += 2;            // cała nazwa
      wynik -= (T.length - (t - start)) * 0.5;                   // brakujące słowa nazwy
      if (wynik > najX) { najX = wynik; koniecX = j; }
    }
    // b) cała nazwa sklejona z 1–5 słów mowy („wyjadę paje fulño” ~ „Veia de Paje Fulni-o”)
    if (x.pelny.length >= 5) {
      let sklejone = '';
      for (let k = 0; k < 5 && slowoNazwy(z[i + k]); k++) {
        sklejone += z[i + k].s;
        if (sklejone.length > x.pelny.length + 2) break;
        if (Math.abs(sklejone.length - x.pelny.length) > 2) continue;
        const l = lev(sklejone, x.pelny);
        if (l <= Math.max(1, Math.floor(x.pelny.length / 6))) {
          const wynik = x.pelny.length + 2 - 1.5 * l;
          if (wynik > najX) { najX = wynik; koniecX = i + k + 1; }
        }
      }
    }
    if (najX > 0) rozwaz(x, najX, koniecX);
  }
  if (!najlepsze.length || najWynik < 3) return null;
  // remis: krótsza nazwa (pełne dopasowanie) wygrywa; z tą samą nazwą różne produkty → do wyboru
  const minDl = Math.min(...najlepsze.map(x => x.slowa.length));
  let kandydaci = najlepsze.filter(x => x.slowa.length === minDl).map(x => x.p);
  // numer „#949” zaraz po nazwie zawęża (biżuteria)
  const nast = z[najKoniec];
  if (kandydaci.length > 1 && nast?.t === 'liczba') {
    const nr = indeks.filter(x => kandydaci.includes(x.p) && x.numer === String(nast.v)).map(x => x.p);
    if (nr.length === 1) return { kandydaci: nr, koniec: najKoniec + 1, wynik: najWynik };
  }
  return { kandydaci, koniec: najKoniec, wynik: najWynik };
}

/** Wariant produktu o wartości v (gramy, ml) albo rozmiarze. */
function wariantO(p, v, jedn) {
  return p.warianty.find(w => {
    const x = wartoscWariantu(w.wariant);
    return x && x.v === v && (!jedn || !x.j || x.j === jedn);
  }) || null;
}

/**
 * Analiza tekstu. Zwraca { pozycje, forma, gotowka, zaplacone, rabat, telefon, klient: { tekst, kandydaci }, nieznane: [], tekst }.
 * Pozycja: { klucz, produkty: [kandydaci], wariant (obiekt cennika lub null), ilosc, iloscDomyslna, cena (zł/szt. lub null), fragment }.
 */
export function analizuj(tekst, { produkty = [], klienci = [], indeks } = {}) {
  const wynik = { pozycje: [], forma: '', gotowka: null, zaplacone: null, rabat: null, telefon: '', klient: null, spoza: false, nieznane: [], tekst };
  // telefon: 9 cyfr (z odstępami / myślnikami), opcjonalnie +48 / kierunkowy
  let t = String(tekst || '');
  const tel = /(\+?\d{2}[\s-]?)?(\d{3}[\s-]?\d{3}[\s-]?\d{3})(?!\d)/.exec(t);
  if (tel) { wynik.telefon = (tel[1] || '').replace(/[\s-]/g, '') + tel[2].replace(/[\s-]/g, ''); t = t.slice(0, tel.index) + ' , ' + t.slice(tel.index + tel[0].length); }
  const z = zetony(t);
  const idx = indeks || indeksProduktow(produkty);
  const uzyte = new Array(z.length).fill(false);

  // 1. produkty
  const trafienia = [];
  for (let i = 0; i < z.length;) {
    if (KLIENT.test(z[i].w || '') && z[i].w !== 'dla') { i++; continue; }
    const d = dopasuj(z, i, idx);
    if (d) { trafienia.push({ od: i, ...d }); for (let k = i; k < d.koniec; k++) uzyte[k] = true; i = d.koniec; }
    else i++;
  }

  // 2. słowa globalne: płatność, zapłacone, rabat, klient
  const nowaForma = f => { if (!wynik.forma) wynik.forma = f; else if (wynik.forma !== f) wynik.forma = [wynik.forma, f].sort().join('+'); };
  for (let i = 0; i < z.length; i++) {
    if (uzyte[i] || z[i].t !== 'slowo') continue;
    const w = z[i].w;
    const f = FORMY.find(([re]) => re.test(w));
    if (f) {
      uzyte[i] = true;
      // „50 gotówką”, „gotówką 50”
      const przed = z[i - 1], po = z[i + 1];
      if (f[1] === 'Gotówka' && przed?.t === 'liczba' && !uzyte[i - 1]) { wynik.gotowka = przed.v; uzyte[i - 1] = true; if (ZL.test(z[i - 2]?.w || '')) uzyte[i - 2] = true; }
      else if (f[1] === 'Gotówka' && przed?.t === 'slowo' && ZL.test(przed.w) && z[i - 2]?.t === 'liczba' && !uzyte[i - 2]) { wynik.gotowka = z[i - 2].v; uzyte[i - 1] = uzyte[i - 2] = true; }
      else if (f[1] === 'Gotówka' && po?.t === 'liczba' && RESZTA.test(z[i + 2]?.w || z[i + 3]?.w || '')) { wynik.gotowka = po.v; uzyte[i + 1] = true; }
      nowaForma(f[1]);
      continue;
    }
    if (w === 'kod' && z[i + 1]?.w === 'qr') { uzyte[i] = uzyte[i + 1] = true; nowaForma('Przelew'); continue; }
    if (PLATNOSC.test(w) || RESZTA.test(w)) { uzyte[i] = true; continue; }
    if (ZAPLACONE.test(w)) { uzyte[i] = true; wynik.zaplacone = z[i - 1]?.w !== 'nie'; if (z[i - 1]?.w === 'nie') uzyte[i - 1] = true; continue; }
    if (POZNIEJ.test(w)) { uzyte[i] = true; wynik.zaplacone = false; continue; }
    if (RABAT.test(w)) {
      uzyte[i] = true;
      for (let k = i + 1; k <= i + 3 && k < z.length; k++) if (z[k].t === 'liczba') { wynik.rabat = z[k].v; uzyte[k] = true; if (PROCENT.test(z[k + 1]?.w || '')) uzyte[k + 1] = true; break; }
      for (let k = i - 1; k >= i - 3 && k >= 0 && wynik.rabat === null; k--) if (z[k].t === 'liczba' && !uzyte[k]) { wynik.rabat = z[k].v; uzyte[k] = true; }
      continue;
    }
    if (PROCENT.test(w) && z[i - 1]?.t === 'liczba' && !uzyte[i - 1]) { wynik.rabat = z[i - 1].v; uzyte[i] = uzyte[i - 1] = true; continue; }
    if (TELEFON.test(w)) { uzyte[i] = true; continue; }
    if (SPOZA.test(w) && /^cenni/.test(z[i + 1]?.w || '')) {
      uzyte[i] = uzyte[i + 1] = true; wynik.spoza = true;
      if (/^produkt/.test(z[i - 1]?.w || '')) uzyte[i - 1] = true;
      continue;
    }
    if (KLIENT.test(w)) {
      // imię / nazwa: do 3 kolejnych słów, które nie są produktem ani słowem kluczowym
      const slowa = [];
      let k = i + 1;
      while (k < z.length && z[k].t === 'slowo' && (POMIN_KLIENT.has(z[k].w) || /^(pan|pani|pana)$/.test(z[k].w))) { uzyte[k] = true; k++; }   // „nazywa się”, „pani”
      while (k < z.length && slowa.length < 3 && z[k].t === 'slowo' && !uzyte[k] && !WYPELNIACZE.has(z[k].w) && !FORMY.some(([re]) => re.test(z[k].w))
        && !PLATNOSC.test(z[k].w) && !ZAPLACONE.test(z[k].w) && !RABAT.test(z[k].w) && !TELEFON.test(z[k].w)) { slowa.push(z[k].surowe); uzyte[k] = true; k++; }
      if (slowa.length) { uzyte[i] = true; wynik.klient = { tekst: slowa.join(' '), kandydaci: [] }; }
      else if (w !== 'dla') uzyte[i] = true;
    }
  }

  // 3. pozycje: liczby i jednostki w lukach między produktami
  const pozycje = trafienia.map((tr, n) => ({ klucz: `${n}:${tr.kandydaci.map(p => p.klucz).join('|')}`, produkty: tr.kandydaci, wariant: null,
    ilosc: null, cena: null, fragment: [], od: tr.od, koniec: tr.koniec }));
  const nowaPozycja = (wzor, wariant) => {
    const p = { ...wzor, klucz: wzor.klucz + '+' + (wariant?.symbol || ''), wariant, ilosc: null, cena: null, fragment: [...wzor.fragment] };
    pozycje.splice(pozycje.indexOf(wzor) + 1, 0, p);
    return p;
  };
  for (let n = 0; n <= pozycje.length; n++) {
    const A = n > 0 ? pozycje[n - 1] : null, B = pozycje[n] || null;
    let od = A ? A.koniec : 0;
    const doI = B ? B.od : z.length;
    let biez = A;                 // pozycja, do której idą wartości (po sklonowaniu „12 i 24” – ostatnia kopia)
    for (let i = od; i < doI; i++) {
      if (uzyte[i] || z[i].t === 'sep') continue;
      const tok = z[i];
      if (tok.t === 'slowo') {
        // rozmiar odzieży („M”, „XL”) tuż po produkcie
        if (biez && !biez.wariant && biez.produkty.length === 1) {
          const r = ROZMIARY.find(x => x.toLowerCase() === tok.w);
          const wr = r && biez.produkty[0].warianty.find(w => String(w.wariant).toUpperCase() === r);
          if (wr) { biez.wariant = wr; uzyte[i] = true; continue; }
        }
        if (SZT.test(tok.w) || RAZY.test(tok.w) || ZL.test(tok.w) || CENA_PRZED.test(tok.w) || JEDN_G.test(tok.w) || JEDN_ML.test(tok.w)) uzyte[i] = true;
        continue;
      }
      // liczba – co to jest?
      const nast = z[i + 1], nast2 = z[i + 2], poprz = z[i - 1];
      const nastW = nast?.t === 'slowo' ? nast.w : '';
      const jedn = JEDN_G.test(nastW) ? 'g' : JEDN_ML.test(nastW) ? 'ml' : '';
      uzyte[i] = true;
      // cena: „za 100 zł”, „po 80”, „100 złotych”
      if (CENA_PRZED.test(poprz?.w || '') || ZL.test(nastW)) {
        if (ZL.test(nastW)) uzyte[i + 1] = true;
        const cel = biez || B;
        if (cel) cel.cena = tok.v;
        continue;
      }
      // tuż przed następnym produktem (ew. z „razy”, „x”, „sztuki”) → ilość następnego, chyba że to gramatura bieżącego
      const tylkoDoB = k => { for (let q = k; q < doI; q++) { if (z[q].t === 'sep' || uzyte[q]) continue; if (z[q].t === 'slowo' && (RAZY.test(z[q].w) || SZT.test(z[q].w) || WYPELNIACZE.has(z[q].w))) continue; return false; } return true; };
      const pasujeDoBiez = biez && biez.produkty.length === 1 && wariantO(biez.produkty[0], tok.v, jedn);
      if (jedn) {
        uzyte[i + 1] = true;
        if (pasujeDoBiez && (!biez.wariant || biez.wariant === pasujeDoBiez)) { biez.wariant = pasujeDoBiez; continue; }
        if (pasujeDoBiez && biez.wariant) { biez = nowaPozycja(biez, pasujeDoBiez); continue; }
        if (B && B.produkty.length === 1 && wariantO(B.produkty[0], tok.v, jedn) && tylkoDoB(i + 2)) { B.wariant = wariantO(B.produkty[0], tok.v, jedn); continue; }
        if (biez) { biez.zlyWariant = `${tok.v} ${jedn}`; continue; }
        if (B) { B.zlyWariant = `${tok.v} ${jedn}`; continue; }
        continue;
      }
      if (SZT.test(nastW) || (RAZY.test(poprz?.w || '') && biez)) {
        if (SZT.test(nastW)) uzyte[i + 1] = true;
        const cel = (biez && biez.ilosc === null) ? biez : (tylkoDoB(i + 1) && B ? B : biez || B);
        if (cel) cel.ilosc = tok.v;
        continue;
      }
      if (RAZY.test(nastW) && z[i + 2]?.t !== 'liczba') {
        uzyte[i + 1] = true;
        const cel = tylkoDoB(i + 2) && B ? B : (biez || B);
        if (cel) cel.ilosc = tok.v;
        continue;
      }
      if (pasujeDoBiez && !biez.wariant) { biez.wariant = pasujeDoBiez; continue; }
      if (pasujeDoBiez && biez.wariant && biez.wariant !== pasujeDoBiez && !(B && tylkoDoB(i + 1))) { biez = nowaPozycja(biez, pasujeDoBiez); continue; }
      if (B && tylkoDoB(i + 1) && B.ilosc === null) { B.ilosc = tok.v; continue; }
      if (biez && biez.ilosc === null) { biez.ilosc = tok.v; continue; }
      if (B && B.ilosc === null) { B.ilosc = tok.v; continue; }
      uzyte[i] = false;      // nie wiadomo, do czego – zostaje w „nie zrozumiałem”
    }
  }
  // produkty z jednym wariantem; ilość domyślna 1; fragment tekstu do podglądu
  for (const p of pozycje) {
    if (!p.wariant && p.produkty.length === 1 && p.produkty[0].warianty.length === 1) p.wariant = p.produkty[0].warianty[0];
    if (p.ilosc === null || !(p.ilosc > 0)) { p.ilosc = 1; p.iloscDomyslna = true; }
    p.fragment = z.slice(p.od, p.koniec).map(x => x.surowe || '').join(' ');
    delete p.od; delete p.koniec;
  }
  wynik.pozycje = pozycje;

  // 4. klient: dopasowanie do bazy (początki słów, odmiana: „Włodka” ~ „Włodek”)
  if (wynik.klient) {
    const slowa = normalizuj(wynik.klient.tekst).split(/\s+/).filter(Boolean).map(w => (w.length >= 5 ? w.slice(0, w.length - 2) : w.slice(0, 3)));
    wynik.klient.kandydaci = klienci.filter(k => {
      const n = normalizuj(k.nazwa).split(/[^a-z0-9]+/).filter(Boolean);
      return slowa.every(s => n.some(x => x.startsWith(s)));
    }).slice(0, 6);
  }
  if (!wynik.klient && wynik.telefon) wynik.klient = { tekst: '', kandydaci: [] };

  // 5. nierozpoznane fragmenty
  let kawalek = [];
  const zamknij = () => { if (kawalek.length) wynik.nieznane.push(kawalek.join(' ')); kawalek = []; };
  z.forEach((tok, i) => {
    if (uzyte[i] || tok.t === 'sep' || (tok.t === 'slowo' && (WYPELNIACZE.has(tok.w) || tok.w.length < 2))) { zamknij(); return; }
    kawalek.push(tok.surowe);
  });
  zamknij();
  if (wynik.forma.includes('+')) {
    const fs = wynik.forma.split('+');
    wynik.forma = fs.includes('Gotówka') && fs.includes('BLIK') ? 'Podzielona' : fs[fs.length - 1];
  }
  if (wynik.forma === 'Gotówka' && wynik.gotowka !== null && /\b(blik|blikiem)\b/.test(normalizuj(t))) wynik.forma = 'Podzielona';
  return wynik;
}
