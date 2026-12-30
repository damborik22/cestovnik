// The user guide, in Czech and English: one text for two places, the app
// (Settings > Guide) and the page guide.html, which can be sent to people who
// don't have the app yet. Words in <q> are labels of the app: when one changes
// in i18n.js, change it here too.
import { getLang } from './i18n.js';

// The app's own buttons, drawn the same as in index.html.
const PATHS = {
  add: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  list: 'M3 5h2v2H3V5zm4 0h14v2H7V5zM3 11h2v2H3v-2zm4 0h14v2H7v-2zm-4 6h2v2H3v-2zm4 0h14v2H7v-2z',
  layers: 'M12 3 2 8.5l10 5.5 10-5.5L12 3zm-7.6 9L2 13.3 12 19l10-5.7-2.4-1.3L12 16.3 4.4 12z',
  filter: 'M3 5h18l-7 8.5V19l-4 2v-7.5L3 5z',
  locate: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9 3h-2.06A7 7 0 0 0 13 5.06V3h-2v2.06A7 7 0 0 0 5.06 11H3v2h2.06A7 7 0 0 0 11 18.94V21h2v-2.06A7 7 0 0 0 18.94 13H21v-2zm-9 6a5 5 0 1 1 0-10 5 5 0 0 1 0 10z',
  settings: 'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.7a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1L11 21h4l.4-2.7c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5-2.2-1.8zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z',
};
const btn = (name) => `<span class="g-btn${name === 'add' ? ' g-add' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${PATHS[name]}"/></svg></span>`;

// web: only on the page, the reader of the app has installed it already.
const SECTIONS = [
  {
    id: 'install', web: true,
    cs: ['Instalace do iPhonu', `
      <p>Cestovník zatím není v App Storu. Zkušební verze se instaluje přes <b>TestFlight</b>, aplikaci přímo od Applu. Potřebuješ iPhone s iOS 16 nebo novějším a pozvánku od toho, kdo ti o Cestovníku řekl.</p>
      <ol>
        <li>V App Storu si stáhni aplikaci <a href="https://apps.apple.com/app/testflight/id899247664" target="_blank" rel="noopener">TestFlight</a>.</li>
        <li>Na iPhonu otevři pozvánku: odkaz, nebo e‑mail, ve kterém klepni na „View in TestFlight“.</li>
        <li>V TestFlightu pozvánku přijmi a nainstaluj Cestovník. Na ploše se objeví jako každá jiná aplikace.</li>
      </ol>
      <p>Zkušební verze platí 90 dní, pak se přestane otevírat. Když ti TestFlight nabídne novou, nainstaluj ji. Starou předtím nemaž: při aktualizaci místa a fotky zůstanou, při smazání o ně přijdeš.</p>`],
    en: ['Installing on an iPhone', `
      <p>Cestovník is not in the App Store yet. The test version is installed with <b>TestFlight</b>, an app made by Apple. You need an iPhone with iOS 16 or newer and an invitation from the person who told you about Cestovník.</p>
      <ol>
        <li>Get the <a href="https://apps.apple.com/app/testflight/id899247664" target="_blank" rel="noopener">TestFlight</a> app from the App Store.</li>
        <li>Open the invitation on your iPhone: the link, or the email, where you tap “View in TestFlight”.</li>
        <li>Accept it in TestFlight and install Cestovník. It appears on your home screen like any other app.</li>
      </ol>
      <p>A test version works for 90 days, then it stops opening. When TestFlight offers a new one, install it. Don’t delete the old one first: updating keeps your places and photos, deleting loses them.</p>`],
  },
  {
    id: 'start',
    cs: ['Co je Cestovník', `
      <p>Cestovník je tvůj cestovní deník na mapě. Každé místo, kde jsi byl nebo byla, má špendlík s fotkami, datem a poznámkou. Uložit si můžeš i místa, kam se teprve chystáš.</p>
      <p>Nikam se nepřihlašuješ. Místa, poznámky a fotky jsou jen v tvém telefonu a ostatní je nevidí. Proto si občas udělej zálohu, návod je níže.</p>`],
    en: ['What Cestovník is', `
      <p>Cestovník is your travel diary on a map. Every place you have been gets a pin with photos, a date and notes. You can also save places you want to visit one day.</p>
      <p>There is nothing to sign in to. Your places, notes and photos are only on your phone and nobody else sees them. That is why you should make a backup now and then, see below.</p>`],
  },
  {
    id: 'add',
    cs: ['Přidat místo', `
      <p>Nejjednodušší je začít fotkami:</p>
      <ol>
        <li>Klepni na ${btn('add')} vpravo dole a pak na <q>Z fotek</q>.</li>
        <li>Vyber fotky pořízené na jednom místě. Poloha a datum se vezmou z nich.</li>
        <li>Doplň název, případně kategorii a poznámku, a klepni na <q>Uložit</q>.</li>
      </ol>
      <p>Jde to i bez fotek:</p>
      <ul>
        <li><b>Křížkem:</b> klepni na ${btn('add')}, posuň mapu tak, aby byl křížek na místě, a klepni na <q>Přidat sem</q>.</li>
        <li><b>Prstem:</b> podrž prst na mapě asi vteřinu a pusť.</li>
        <li><b>Hledáním:</b> napiš název nahoře do hledání, vyber výsledek a klepni na <q>+ Navštíveno</q> nebo <q>+ Chci navštívit</q>.</li>
      </ul>
      <p>Když už máš poblíž jiné místo, Cestovník se zeptá, jestli není stejné. Klepni na něj, nebo zvol <q>Nové místo</q>.</p>`],
    en: ['Adding a place', `
      <p>The easiest way is to start with photos:</p>
      <ol>
        <li>Tap ${btn('add')} at the bottom right, then <q>From photos</q>.</li>
        <li>Pick photos taken at one place. The position and date come from them.</li>
        <li>Fill in a name, a category and notes if you like, and tap <q>Save</q>.</li>
      </ol>
      <p>You can do it without photos too:</p>
      <ul>
        <li><b>With the cross:</b> tap ${btn('add')}, move the map so the cross is on the spot and tap <q>Add here</q>.</li>
        <li><b>With a finger:</b> hold your finger on the map for about a second, then let go.</li>
        <li><b>By searching:</b> type a name in the search box at the top, pick a result and tap <q>+ Visited</q> or <q>+ Want to visit</q>.</li>
      </ul>
      <p>If you already have a place close by, Cestovník asks whether it is the same one. Tap that place, or choose <q>New place</q>.</p>`],
  },
  {
    id: 'share',
    cs: ['Poslat fotky z aplikace Fotky', `
      <ol>
        <li>V aplikaci Fotky vyber snímky a klepni na tlačítko sdílení (čtvereček se šipkou nahoru).</li>
        <li>V řadě aplikací vyber <b>Cestovník</b>. Pokud tam není, posuň řadu doleva až na konec a hledej ho pod „Další“. Najednou jde poslat nejvýš 100 fotek a žádná videa, jinak se Cestovník nenabídne.</li>
        <li>Klepni na <q>Hotovo</q>, otevři Cestovník a vyber, jestli je to <q>Nové místo</q>, nebo je přidáš k místu, které už máš.</li>
      </ol>`],
    en: ['Sending photos from the Photos app', `
      <ol>
        <li>In the Photos app select your pictures and tap the share button (a square with an arrow pointing up).</li>
        <li>Pick <b>Cestovník</b> in the row of apps. If it is not there, swipe the row to the end and look under “More”. You can send up to 100 photos at once and no videos, otherwise Cestovník is not offered.</li>
        <li>Tap <q>Done</q>, open Cestovník and choose whether it is a <q>New place</q> or belongs to a place you already have.</li>
      </ol>`],
  },
  {
    id: 'old',
    cs: ['Přidat staré výlety najednou', `
      <ol>
        <li>Otevři ${btn('settings')} Nastavení a najdi <q>Import starých výletů z fotek</q>.</li>
        <li>Klepni na <q>Celé album</q> (od iOS 17) a vyber album, vezmou se z něj všechny fotky. iPhone se poprvé zeptá na přístup k fotkám, povol plný přístup. Nebo klepni na <q>Vybrat fotky</q> a vyber je sám.</li>
        <li>Cestovník je sám rozdělí na místa podle dne a polohy. Projdi seznam, zkontroluj nebo doplň názvy a zruš zaškrtnutí u míst, která nechceš.</li>
        <li>Klepni na <q>Importovat vybraná místa</q>.</li>
      </ol>
      <p><b>Fotky bez polohy</b> přijdou na řadu hned potom. Cestovník je ukáže podle dnů a podle času navrhne, kam nejspíš patří. Označ fotky, které patří k sobě, vyber místo a klepni na <q>Přidat</q>. Když k žádnému místu nepatří, klepni na <q>+ Nové místo</q>, posuň mapu pod křížkem, dej <q>Přidat sem</q> a ulož. Co nechceš, nech být a klepni dole na <q>Hotovo, zbylé nepřidávat</q>.</p>`],
    en: ['Adding many old trips at once', `
      <ol>
        <li>Open ${btn('settings')} Settings and find <q>Import old trips from photos</q>.</li>
        <li>Tap <q>Whole album</q> (iOS 17 or newer) and choose an album to take all its photos. The first time, the iPhone asks about access to your photos: allow full access. Or tap <q>Choose photos</q> and pick them yourself.</li>
        <li>Cestovník sorts them into places by day and position. Go through the list, check or fill in the names and untick what you don’t want.</li>
        <li>Tap <q>Import selected places</q>.</li>
      </ol>
      <p><b>Photos without a position</b> come right after that. Cestovník shows them by day and uses the time to suggest where they probably belong. Mark the photos that belong together, choose a place and tap <q>Add</q>. If they belong to none of your places, tap <q>+ New place</q>, move the map under the cross, tap <q>Add here</q> and save. Leave what you don’t want and tap <q>Done, leave out the rest</q> at the bottom.</p>`],
  },
  {
    id: 'place',
    cs: ['Prohlížet a upravovat místa', `
      <ul>
        <li>Klepni na špendlík a místo se otevře. Klepnutím na fotku ji zvětšíš, tažením do strany přejdeš na další.</li>
        <li>Když mapu hodně oddálíš, špendlíky se změní na tečky. Klepnout jde i na ně.</li>
        <li><q>Upravit</q> slouží ke změně názvu, data, poznámky, kategorií i fotek. Fotka s hvězdičkou se ukazuje na mapě.</li>
        <li>Místo je na mapě špatně? V úpravách klepni na <q>📍 Přesunout</q>, posuň mapu pod křížkem, potvrď <q>Přesunout sem</q> a nakonec <q>Uložit</q>.</li>
        <li>Další návštěva stejného místa? V úpravách klepni na <q>+ Další návštěva</q>. Každá návštěva má své datum a fotky.</li>
        <li>Máš jedno místo na mapě dvakrát? Otevři to, které má zůstat, a klepni na <q>Sloučit s jiným místem…</q></li>
        <li><q>Navigovat</q> otevře cestu na místo v Mapy.com.</li>
      </ul>`],
    en: ['Viewing and editing places', `
      <ul>
        <li>Tap a pin to open the place. Tap a photo to enlarge it, swipe sideways for the next one.</li>
        <li>When you zoom far out, pins turn into dots. You can tap those too.</li>
        <li><q>Edit</q> is for changing the name, date, notes, categories and photos. The photo with a star is shown on the map.</li>
        <li>Is the place in the wrong spot? While editing tap <q>📍 Move</q>, move the map under the cross, confirm with <q>Move here</q> and then <q>Save</q>.</li>
        <li>Been there again? While editing tap <q>+ Another visit</q>. Each visit has its own date and photos.</li>
        <li>Is one place on the map twice? Open the one to keep and tap <q>Merge with another place…</q></li>
        <li><q>Navigate</q> opens the route to the place in Mapy.com.</li>
      </ul>`],
  },
  {
    id: 'list',
    cs: ['Seznam, výlety a filtr', `
      <ul>
        <li>${btn('list')} nahoře otevře <b>seznam míst</b> se statistikami. Vybírat můžeš podle roku a kraje.</li>
        <li><b>Výlet</b> spojí víc míst dohromady, třeba celou dovolenou. V seznamu klepni na <q>Výlety</q>, pak na <q>+ Nový výlet</q>, napiš název, zaškrtni místa a dej <q>Uložit</q>.</li>
        <li>${btn('filter')} je <b>filtr</b>: na mapě ukáže jen vybraný rok nebo kategorie. Oranžová tečka na tlačítku znamená, že je část míst skrytá. Vrátíš je přes <q>Zobrazit vše</q>.</li>
      </ul>`],
    en: ['List, trips and filter', `
      <ul>
        <li>${btn('list')} at the top opens the <b>list of places</b> with statistics. You can narrow it down by year and region.</li>
        <li>A <b>trip</b> joins several places together, such as a whole holiday. In the list tap <q>Trips</q>, then <q>+ New trip</q>, type a name, tick the places and tap <q>Save</q>.</li>
        <li>${btn('filter')} is the <b>filter</b>: it shows only a chosen year or categories on the map. An orange dot on the button means some places are hidden. Bring them back with <q>Show all</q>.</li>
      </ul>`],
  },
  {
    id: 'categories',
    cs: ['Kategorie', `
      <p>Každé místo může mít jednu nebo víc kategorií. První vybraná dává barvu špendlíku.</p>
      <ul>
        <li><b>Zapnout a vypnout:</b> otevři ${btn('settings')} Nastavení a v části Kategorie klepni na <q>Zapnuto … z …</q>. Na zapnutí tam čekají další, třeba Sport, Kostely nebo Zoo. Vypnutá kategorie zmizí z mapy, filtru i úprav, ale u míst zůstane uložená a po zapnutí se vrátí.</li>
        <li><b>Vlastní kategorie:</b> pod seznamem klepni na <q>+ Vlastní kategorie</q>. Napiš název, vyber ikonu nebo napiš jakékoli emoji a zvol barvu. Duhové kolečko za barvami otevře výběr libovolné barvy. Nakonec dej <q>Uložit</q>.</li>
        <li><b>Upravit nebo smazat:</b> klepni na tužku vedle své kategorie. Když ji smažeš, místa zůstanou, jen ji nebudou mít. Když ji znovu vytvoříš se stejným názvem, vrátí se jim.</li>
        <li><b>V záloze:</b> vlastní kategorie se přenášejí se zálohou. Když si obnovíš zálohu od někoho z rodiny, přibudou ti i jeho kategorie. Pokud už máš stejně pojmenovanou, spojí se v jednu a vzhled zůstane tvůj. Pozdější změny názvu, ikony nebo barvy přijdou s další zálohou.</li>
        <li>Obnovení zapne i kategorie jako Sport nebo Kostely, pokud je místa ze zálohy používají. Kategorie, které máš ručně zapnuté nebo vypnuté, nechá být.</li>
      </ul>`],
    en: ['Categories', `
      <p>A place can have one or more categories. The first one you pick gives the pin its colour.</p>
      <ul>
        <li><b>Switching on and off:</b> open ${btn('settings')} Settings and tap <q>… of … on</q> under Categories. More are waiting there to be switched on, such as Sport, Churches or Zoos. A category that is off disappears from the map, the filter and editing, but stays saved with its places and returns when you switch it on.</li>
        <li><b>Your own category:</b> tap <q>+ Your own category</q> below the list. Type a name, choose an icon or type any emoji, and pick a colour. The rainbow circle after the colours lets you pick any colour. Then tap <q>Save</q>.</li>
        <li><b>Changing or deleting:</b> tap the pencil next to your category. If you delete it, its places stay, just without it. If you create it again with the same name, they get it back.</li>
        <li><b>In the backup:</b> your own categories travel with the backup. When you restore one from someone in the family, their categories are added too. If you already have one with the same name, the two become one and yours keeps its look. Later changes to the name, icon or colour arrive with the next backup.</li>
        <li>Restoring also switches on categories such as Sport or Churches if places in the backup use them. It leaves alone the ones you have switched yourself.</li>
      </ul>`],
  },
  {
    id: 'map',
    cs: ['Mapa, poloha a mapa bez signálu', `
      <ul>
        <li>${btn('locate')} ukáže, kde právě jsi. Poprvé se iPhone zeptá, jestli to Cestovníku dovolíš.</li>
        <li>${btn('layers')} mění vzhled mapy, třeba na leteckou (potřebuje klíč Mapy.com, viz níže).</li>
        <li><b>Bez signálu:</b> v ${btn('settings')} Nastavení najdi <q>Offline mapa</q> a na Wi‑Fi si stáhni mapu Česka, zabere asi 500 MB. Bez signálu se pak zapne sama.</li>
        <li><b>Turistická a letecká mapa</b> potřebují klíč Mapy.com. Pokud ti ho někdo poslal, vlož ho v Nastavení do pole <q>Mapy.com API klíč</q> a dole klepni na <q>Uložit</q>. Bez klíče Cestovník funguje také, jen s mapou OpenStreetMap a názvy míst píšeš ručně. Upozornění na chybějící klíč po spuštění pak můžeš ignorovat.</li>
      </ul>`],
    en: ['Map, location and maps without signal', `
      <ul>
        <li>${btn('locate')} shows where you are. The first time, the iPhone asks whether Cestovník may know.</li>
        <li>${btn('layers')} changes how the map looks, for example to aerial (needs a Mapy.com key, see below).</li>
        <li><b>Without signal:</b> in ${btn('settings')} Settings find <q>Offline map</q> and download the map of Czechia on Wi‑Fi, it takes about 500 MB. It then turns on by itself when there is no signal.</li>
        <li><b>The outdoor and aerial maps</b> need a Mapy.com key. If someone sent you one, paste it into <q>Mapy.com API key</q> in Settings and tap <q>Save</q> at the bottom. Cestovník works without a key too, only with the OpenStreetMap map, and you type the names of places yourself. You can then ignore the note about the key when the app starts.</li>
      </ul>`],
  },
  {
    id: 'backup',
    cs: ['Záloha: nepřijít o vzpomínky', `
      <p class="g-note"><b>Nemaž Cestovník z telefonu, dokud nemáš zálohu.</b> S aplikací se smažou i všechna místa a fotky v ní.</p>
      <ol>
        <li>Otevři ${btn('settings')} Nastavení a v části Záloha klepni na <q>Zálohovat</q>.</li>
        <li>Počkej, až se soubor připraví, a klepni na <q>Uložit zálohu</q>.</li>
        <li>V nabídce najdi „Uložit do Souborů“ (možná o kus níž), vyber složku na iCloud Drivu a potvrď uložení.</li>
        <li>Vrať se do Cestovníku a klepni na <q>Dokončit</q>.</li>
      </ol>
      <p>Dělej to po každém větším výletu. V záloze jsou i fotky v plné kvalitě, takže může být velká. Když v telefonu není dost místa, rozdělí se na víc souborů a Cestovník tě provede jedním po druhém.</p>
      <p><b>Nový telefon:</b> nainstaluj Cestovník, v Nastavení klepni na <q>Obnovit</q> a vyber soubor zálohy. Obnovení nic nezdvojí. Stejně můžeš deník předat i někomu z rodiny: pošli mu soubor zálohy a on si ho u sebe obnoví. Přenesou se i tvoje vlastní kategorie. Když už máte oba stejně pojmenovanou, spojí se v jednu.</p>`],
    en: ['Backup: keep your memories safe', `
      <p class="g-note"><b>Don’t delete Cestovník from your phone until you have a backup.</b> Deleting the app also deletes every place and photo in it.</p>
      <ol>
        <li>Open ${btn('settings')} Settings and tap <q>Back up</q> in the Backup part.</li>
        <li>Wait until the file is ready and tap <q>Save backup</q>.</li>
        <li>Find “Save to Files” in the menu (you may need to scroll down), choose a folder on iCloud Drive and confirm.</li>
        <li>Go back to Cestovník and tap <q>Finish</q>.</li>
      </ol>
      <p>Do this after every bigger trip. The backup includes your photos in full quality, so it can be large. If the phone is short of space, it is split into several files and Cestovník takes you through them one by one.</p>
      <p><b>New phone:</b> install Cestovník, tap <q>Restore</q> in Settings and pick the backup file. Restoring does not create duplicates. You can pass your diary to someone in the family the same way: send them the backup file and they restore it on their phone. Your own categories come along. If you both have one with the same name, the two become one.</p>`],
  },
  {
    id: 'help',
    cs: ['Když něco nejde', `
      <ul>
        <li><b>Fotky nemají polohu.</b> Pokud výběr fotek nabízí Volby, zkontroluj, že je v nich zapnutá Poloha. Pro příští fotky ji povol v Nastavení iPhonu › Soukromí a zabezpečení › Polohové služby › Fotoaparát. Místo můžeš vždy posunout ručně.</li>
        <li><b>Fotky se nenačtou.</b> Možná jsou jen na iCloudu. Zkus to znovu na Wi‑Fi.</li>
        <li><b>Zmizela mi místa.</b> Nejspíš je zapnutý filtr, výlet nebo rok. Klepni na ${btn('filter')} a na <q>Zobrazit vše</q>, případně na ✕ v barevném proužku nahoře.</li>
        <li><b>Nenajde to moji polohu.</b> Povol ji v Nastavení iPhonu › Aplikace › Cestovník › Poloha. Na starším iOS je Cestovník přímo v Nastavení dole.</li>
        <li><b>Něco jiného?</b> Napiš tomu, kdo tě pozval. Nejvíc pomůže snímek obrazovky.</li>
      </ul>`],
    en: ['When something doesn’t work', `
      <ul>
        <li><b>Photos have no position.</b> If the photo picker shows Options, check that Location is on there. For future photos allow it in iPhone Settings › Privacy & Security › Location Services › Camera. You can always move a place by hand.</li>
        <li><b>Photos don’t load.</b> They may be only in iCloud. Try again on Wi‑Fi.</li>
        <li><b>My places are gone.</b> A filter, a trip or a year is probably on. Tap ${btn('filter')} and <q>Show all</q>, or the ✕ in the coloured strip at the top.</li>
        <li><b>It can’t find my location.</b> Allow it in iPhone Settings › Apps › Cestovník › Location. On older iOS, Cestovník is directly in Settings, near the bottom.</li>
        <li><b>Something else?</b> Write to the person who invited you. A screenshot helps most.</li>
      </ul>`],
  },
];

// Fills el with the guide in the current language; the first section is open.
export function renderGuide(el, { web = false } = {}) {
  el.innerHTML = SECTIONS.filter((s) => web || !s.web).map((s, i) => {
    const [title, body] = s[getLang()];
    return `<details id="g-${s.id}"${i ? '' : ' open'}><summary>${title}</summary><div class="g-body">${body}</div></details>`;
  }).join('');
}
