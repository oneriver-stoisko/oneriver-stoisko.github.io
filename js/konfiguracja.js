// Stałe aplikacji stoiska. Dane do płatności są domyślne dla wszystkich urządzeń;
// na danym urządzeniu można je zmienić w Ustawieniach.

export const WERSJA = '0.33.0';
// Zakładka „Liczenie” u Grażynki (inwentaryzacja w telefonie). Na razie wyłączona: Grażynka liczy na kartce, Darius wpisuje w Sklep → Inwentaryzacja.
export const LICZENIE_U_GRAZYNKI = false;

// Stoisko ma własny adres (osobna „strona” dla telefonu – inaczej Chrome na Androidzie myli je z Finansami).
export const ADRES_STOISKA = 'https://oneriver-stoisko.github.io/';
export const WYMAGANE_API = 9; // tryb prosty (Grażynka) wymaga API 11

// Transport przy wysyłce: osobna pozycja zamówienia (na paragonie usługa) – symbol z Subiekta i domyślna kwota.
export const SYMBOL_TRANSPORTU = 'TRAN';
// Starsze zamówienia (do 0.4.5) miały transport pod symbolem TRANS.
export const czyTransport = symbol => symbol === 'TRAN' || symbol === 'TRANS';
export const TRANSPORT_DOMYSLNY = 12;

/**
 * Pozycje spoza cennika → kartoteki zbiorcze w Subiekcie, po jednej na grupę: INCO_01_RAPE, INCO_03_BIZUTERIA…
 * (OFI_… w pliku OFI). W Subiekcie to towar z ceną 0 i nazwą = symbol (stan wprowadzony raz dokumentem PW); prawdziwa cena idzie na paragonie,
 * a nazwa wpisana przy sprzedaży i uwaga – w uwagach paragonu. „grupa” = nazwa grupy w Subiekcie (różni się w INCO i OFI).
 */
export const GRUPY_SPOZA = [
  { k: '01', sym: 'RAPE', nazwa: 'Rapé', grupa: { INCO: '01_Rape', OFI: 'RAPE' } },
  { k: '02', sym: 'AKC_RAPE', nazwa: 'Akcesoria do rapé', grupa: { INCO: '02_Akc. do Rape', OFI: '02_Akc. do Rape' } },
  { k: '03', sym: 'BIZUTERIA', nazwa: 'Biżuteria', grupa: { INCO: '03_Bizuteria', OFI: '03_Bizuteria' } },
  { k: '04', sym: 'WYSTROJ', nazwa: 'Wystrój wnętrz', grupa: { INCO: '04_ Wystroj wnetrz', OFI: '04_Wystroj wnetrz' } },
  { k: '05', sym: 'INSTRUMENTY', nazwa: 'Instrumenty', grupa: { INCO: '05_Instrumenty', OFI: '05_Instrumenty' } },
  { k: '06', sym: 'ODZIEZ', nazwa: 'Odzież', grupa: { INCO: '06_Odziez', OFI: '06_Odziez' } },
  { k: '07', sym: 'ZIELARNIA', nazwa: 'Zielarnia i olejki', grupa: { INCO: 'PLYNY I ZIELARNIA', OFI: 'PLYNY I ZIELARNIA' } },
  { k: '08', sym: 'INNE', nazwa: 'Inne', grupa: { INCO: 'Podstawowa', OFI: 'Podstawowa' } },
];
const podmiotSpoza = p => (String(p || '').toUpperCase() === 'OFI' ? 'OFI' : 'INCO');
export const grupaSpoza = k => GRUPY_SPOZA.find(g => g.k === String(k || ''));
/** Symbol kartoteki zbiorczej, np. INCO_03_BIZUTERIA. */
export const symbolSpoza = (k, podmiot) => { const g = grupaSpoza(k); return g ? `${podmiotSpoza(podmiot)}_${g.k}_${g.sym}` : ''; };
/** Grupa z symbolu kartoteki zbiorczej (INCO_03_BIZUTERIA → Biżuteria) albo null. */
export const grupaSymbolu = symbol => { const m = /^(INCO|OFI)_(\d\d)_/.exec(String(symbol || '')); return m ? grupaSpoza(m[2]) || null : null; };
/** Kartoteka zbiorcza do pliku EPP (nazwa w Subiekcie, grupa podmiotu, cena 0). */
export const kartotekaSpoza = (g, podmiot) => ({ symbol: symbolSpoza(g.k, podmiot), nazwa: symbolSpoza(g.k, podmiot), typ: 'towar',
  grupa: g.grupa[podmiotSpoza(podmiot)], jm: 'szt.', vat: 23, cena: 0, cenaCennik: 0 });

// Publiczny formularz zamówień dla klientów (link do wysłania klientowi).
export const ADRES_FORMULARZA = 'https://oneriver-stoisko.github.io/zamow/';

/**
 * Stałe dane do płatności wpisane też w stronę zaplata.html. Krótki link do kodu QR („d=1”) pomija te, które się zgadzają –
 * kod ma wtedy mniej kwadracików i aparat łapie go od razu. Gdy w Ustawieniach są inne dane, link podaje je wprost.
 */
export const ZAPLATA_STALE = { o: 'Dariusz Slusarczyk', a: '96114020040000340277772198', ad: 'Nalewki 5/6, 00-187 Warszawa', b: '739001013', r: 'dariusoneriver' };

export const PLATNOSC_DOMYSLNA = {
  adres: 'Nalewki 5/6, 00-187 Warszawa',
  odbiorca: 'Darius',
  konto: '96 1140 2004 0000 3402 7777 2198',
  blik: '739 001 013',
  // przelew w euro (zamówienia zagraniczne) – uzupełnij w Ustawieniach
  odbiorcaEur: '',
  kontoEur: '',
  swift: '',
};

// [wartość w kolumnie forma_platnosci, etykieta na przycisku]
export const FORMY = [
  ['Przelew', 'Przelew'],
  ['BLIK', 'BLIK na telefon'],
  ['Gotówka', 'Gotówka'],
  ['Karta', 'Karta'],
  ['Revolut', 'Revolut'],
  ['Pobranie', 'Za pobraniem'],
];
// Formy, przy których klient płaci później – SMS zawiera dane do płatności.
export const PLATNE_POZNIEJ = new Set(['Przelew', 'BLIK', 'Revolut', 'Pobranie']);
/** Link do profilu Revolut (Revtag z Ustawień, np. „@darius” → https://revolut.me/darius). */
export const linkRevolut = tag => {
  // przyjmuje „@darius”, „darius”, „revolut.me/darius” albo cały link https://revolut.me/darius
  const t = String(tag || '').trim().replace(/^(https?:\/\/)?(www\.)?revolut\.me\//i, '').replace(/^@/, '').split(/[/?#\s]/)[0].replace(/[^A-Za-z0-9._-]/g, '');
  return t ? 'https://revolut.me/' + t : '';
};
// Za pobraniem: klient płaci przy odbiorze (kurier/listonosz), pieniądze przychodzą przelewem od przewoźnika – w Finansach jak przelew.
export const POBRANIE = 'Pobranie';

export const STATUSY = {
  nowe: 'nowe',                     // z formularza klienta – czeka na Twoje potwierdzenie
  czeka: 'czeka na płatność',
  oplacone: 'opłacone',
  anulowane: 'anulowane',
};

export const PODMIOTY = ['INCO', 'OFI'];

// Magazyn sprzedaży = kasa, do której trafia gotówka (rozliczenie kasy w Finansach). Wartość w ZAMOWIENIA.magazyn = symbol z Subiekta.
// Nazwy jak w Subiekcie GT (INCO: INC, GR; OFI: ONE). Kasa: INC i ONE – Elsterska, GR – Grażynka.
export const MAGAZYNY = [['INC', 'INC - Główny (Elsterska)'], ['GR', 'GR - Grażanka'], ['ONE', 'ONE - Główny (OFI)']];
/** Symbol magazynu z dawnego wpisu tekstowego („Główny”, „INC Główny”, „Grażanka” …). */
export const symbolMagazynu = m => {
  const t = String(m || '');
  if (/^\s*gr\b|gra[zż]/i.test(t)) return 'GR';
  if (/^\s*one\b/i.test(t)) return 'ONE';
  return 'INC';
};
/** Magazyn zamówienia z arkusza: wpisany → symbol; pusty → wg osoby wysyłającej (Grażynka = GR), inaczej INC. */
export const magazynZam = z => (String(z?.magazyn || '').trim() ? symbolMagazynu(z.magazyn) : z?.realizuje === 'Grażynka' ? 'GR' : 'INC');
/** Znaczek magazynu (lista, nagłówek zamówienia). */
export const ZNACZKI_MAGAZYNOW = { INC: 'INC Elsterska', GR: 'GR Grażynka', ONE: 'ONE (OFI)' };

// Kto realizuje wysyłkę zamówień (wybór przy zamówieniu; trafia do kolumny ZAMOWIENIA.realizuje).
export const OSOBY_WYSYLKI = ['Olek', 'Grażynka'];

// Przewoźnicy przy wysyłce: [wartość w ZAMOWIENIA.przewoznik, etykieta]. Monitoring statusów działa dla InPost.
export const PRZEWOZNICY = [['InPost', 'InPost'], ['InPost International', 'InPost International'], ['Poczta Polska', 'Poczta Polska'], ['Inny', 'Inny przewoźnik']];
export const MIEDZYNARODOWY = 'InPost International';
/** InPost krajowy i InPost International: paczkomat/punkt, zrzuty z InPost Mobile, numer 24 cyfry, monitoring statusów. */
export const czyInPost = p => !p || p === 'InPost' || p === MIEDZYNARODOWY;
// „Inny przewoźnik” – lista pod adresem (wartość trafia do ZAMOWIENIA.przewoznik); „Inny” = link uniwersalny (parcelsapp).
export const PRZEWOZNICY_INNI = [['Poczta Polska', 'Poczta Polska'], ['DPD', 'DPD'], ['DHL', 'DHL'], ['GLS', 'GLS'], ['UPS', 'UPS'], ['FedEx', 'FedEx'],
  ['Orlen Paczka', 'Orlen Paczka'], ['Inny', 'Inny przewoźnik']];
export const linkSledzeniaPrzewoznika = (przewoznik, nr) => {
  const n = encodeURIComponent(String(nr || '').replace(/\s+/g, ''));
  if (!n) return '';
  switch (przewoznik) {
    case 'Poczta Polska': return `https://emonitoring.poczta-polska.pl/?numer=${n}`;
    case 'DPD': return `https://tracktrace.dpd.com.pl/parcelDetails?typ=1&p1=${n}`;
    case 'DHL': return `https://www.dhl.com/pl-pl/home/sledzenie.html?tracking-id=${n}`;
    case 'GLS': return `https://gls-group.com/PL/pl/sledzenie-paczek?match=${n}`;
    case 'UPS': return `https://www.ups.com/track?loc=pl_PL&tracknum=${n}`;
    case 'FedEx': return `https://www.fedex.com/fedextrack/?trknbr=${n}`;
    case 'Orlen Paczka': return `https://www.orlenpaczka.pl/sledz-paczke/?numer=${n}`;
    default:
      if (czyInPost(przewoznik)) return `https://inpost.pl/sledzenie-przesylek?number=${n.replace(/\D/g, '')}`;
      return `https://parcelsapp.com/pl/tracking/${n}`;          // inny przewoźnik – wyszukiwarka wielu firm kurierskich
  }
};

export const ETYKIETY_STATUSOW = { nowe: 'do potwierdzenia' };

// Grupy produktów z poziomami cen: kategoria katalogu → grupa (kolumna KLIENCI.poziom_<grupa>).
export const GRUPY_POZIOMOW = { 'Rapé': 'rape', 'Zielarnia i olejki': 'zielarnia' };
export const NAZWY_GRUP_POZIOMOW = { rape: 'Rapé', zielarnia: 'Zielarnia i olejki' };
export const KATEGORIE_FORMULARZA_DOMYSLNE = ['Rapé', 'Akcesoria do rapé', 'Zielarnia i olejki'];

// Kolejność kategorii jak w sklepie oneriver.pl.
export const KOLEJNOSC_KATEGORII = ['Rapé', 'Akcesoria do rapé', 'Zielarnia i olejki', 'Biżuteria', 'Odzież', 'Wystrój wnętrz i inne', 'Instrumenty etniczne'];

// Gotowe metody wysyłki do szybkiego dodania (ceny uzupełniasz sam).
export const PRZYKLADOWE_WYSYLKI = [
  { nazwa: 'Paczkomat InPost', opis: 'Wybierz paczkomat na mapie albo wpisz jego numer', wymaga_adresu: true, zasieg: 'pl' },
  { nazwa: 'Paczkomat InPost – za pobraniem', opis: 'Płacisz w paczkomacie przy odbiorze', wymaga_adresu: true, pobranie: true, zasieg: 'pl' },
  { nazwa: 'Kurier InPost', opis: 'Dostawa pod wskazany adres', wymaga_adresu: true, zasieg: 'pl' },
  { nazwa: 'Kurier InPost – za pobraniem', opis: 'Płacisz kurierowi przy odbiorze', wymaga_adresu: true, pobranie: true, zasieg: 'pl' },
  { nazwa: 'Poczta Polska', opis: 'Paczka pocztowa pod wskazany adres', wymaga_adresu: true, zasieg: 'pl' },
  { nazwa: 'Poczta Polska – za pobraniem', opis: 'Płacisz listonoszowi albo w placówce przy odbiorze', wymaga_adresu: true, pobranie: true, zasieg: 'pl' },
  { nazwa: 'Odbiór osobisty – Warszawa', opis: 'Umówimy się telefonicznie', wymaga_adresu: false, zasieg: 'pl' },
  { nazwa: 'InPost International (Europe)', opis: 'Parcel lockers and pickup points across Europe', wymaga_adresu: true, zasieg: 'zagranica' },
  { nazwa: 'International courier', opis: 'Courier delivery to your door', wymaga_adresu: true, zasieg: 'zagranica' },
  { nazwa: 'Polish Post – international parcel', opis: 'Standard international post', wymaga_adresu: true, zasieg: 'zagranica' },
  { nazwa: 'International shipping – cost to be confirmed', opis: 'We will confirm the shipping cost with you before payment', wymaga_adresu: true, do_ustalenia: true, zasieg: 'zagranica' },
];
export const ZASIEGI = [['pl', 'Polska'], ['zagranica', 'Za granicą'], ['wszedzie', 'Wszędzie']];
export const JEZYKI_FORMULARZA = [['pl', 'polski'], ['en', 'angielski'], ['es', 'hiszpański'], ['fr', 'francuski'], ['de', 'niemiecki']];
