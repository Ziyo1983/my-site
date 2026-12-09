// Иллюстрации-заглушки товаров (SVG). Реальные фото задаются полем images[] в products.js.
// Палитра: графит, лайм, голубой, белый — совпадает с темой приложения.
const INK = '#1B1F26', INK2 = '#3A414C', LIME = '#C2F542', SKY = '#8EC5F2', GREY = '#CBD2DB', WHITE = '#FFFFFF';

const ART = {
  holder: `<rect x="86" y="150" width="28" height="16" rx="6" fill="${INK2}"/><rect x="94" y="118" width="12" height="36" rx="5" fill="${INK2}"/>
    <circle cx="100" cy="112" r="20" fill="${LIME}" stroke="${INK}" stroke-width="3"/>
    <rect x="62" y="22" width="76" height="116" rx="14" fill="${INK}"/><rect x="68" y="30" width="64" height="100" rx="9" fill="${SKY}"/>
    <rect x="86" y="25" width="28" height="4" rx="2" fill="${INK2}"/><circle cx="100" cy="86" r="14" fill="${WHITE}" opacity=".85"/><rect x="76" y="40" width="30" height="6" rx="3" fill="${WHITE}" opacity=".85"/>`,

  ventholder: `<rect x="24" y="132" width="152" height="44" rx="10" fill="${GREY}"/>
    <rect x="34" y="140" width="132" height="7" rx="3.500" fill="${INK2}"/><rect x="34" y="153" width="132" height="7" rx="3.500" fill="${INK2}"/>
    <rect x="86" y="120" width="28" height="30" rx="6" fill="${LIME}" stroke="${INK}" stroke-width="3"/>
    <rect x="58" y="22" width="84" height="104" rx="14" fill="${INK}"/><rect x="64" y="30" width="72" height="88" rx="9" fill="${SKY}"/>
    <rect x="72" y="40" width="34" height="6" rx="3" fill="${WHITE}" opacity=".85"/><circle cx="100" cy="82" r="14" fill="${WHITE}" opacity=".85"/>`,

  charger: `<rect x="66" y="56" width="68" height="108" rx="18" fill="${INK}"/>
    <rect x="66" y="94" width="68" height="14" fill="${LIME}"/>
    <rect x="76" y="22" width="48" height="40" rx="12" fill="${GREY}"/><rect x="86" y="32" width="28" height="16" rx="8" fill="${INK}"/>
    <rect x="94" y="38" width="12" height="4" rx="2" fill="${GREY}"/>
    <circle cx="100" cy="132" r="8" fill="${INK2}"/><circle cx="100" cy="132" r="3" fill="${LIME}"/>`,

  cables: `<path d="M30 60 C 80 20, 120 100, 170 60" fill="none" stroke="${INK}" stroke-width="9" stroke-linecap="round"/>
    <path d="M30 100 C 80 60, 120 140, 170 100" fill="none" stroke="${LIME}" stroke-width="9" stroke-linecap="round"/>
    <path d="M30 140 C 80 100, 120 180, 170 140" fill="none" stroke="${SKY}" stroke-width="9" stroke-linecap="round"/>
    <rect x="14" y="50" width="22" height="20" rx="5" fill="${INK2}"/><rect x="164" y="50" width="22" height="20" rx="5" fill="${INK2}"/>
    <rect x="14" y="90" width="22" height="20" rx="5" fill="${INK2}"/><rect x="164" y="90" width="22" height="20" rx="5" fill="${INK2}"/>
    <rect x="14" y="130" width="22" height="20" rx="5" fill="${INK2}"/><rect x="164" y="130" width="22" height="20" rx="5" fill="${INK2}"/>`,

  organizer: `<rect x="30" y="64" width="140" height="102" rx="16" fill="${INK}"/>
    <rect x="30" y="64" width="140" height="22" rx="11" fill="${INK2}"/>
    <rect x="42" y="98" width="50" height="56" rx="9" fill="${INK2}"/><rect x="100" y="98" width="58" height="26" rx="9" fill="${INK2}"/>
    <circle cx="129" cy="143" r="13" fill="none" stroke="${LIME}" stroke-width="4"/>
    <path d="M44 76h112" stroke="${LIME}" stroke-width="3" stroke-dasharray="6 5" stroke-linecap="round"/>
    <rect x="56" y="38" width="44" height="30" rx="7" fill="${SKY}" transform="rotate(-8 78 53)"/>`,

  backorganizer: `<rect x="46" y="18" width="108" height="164" rx="16" fill="${INK2}"/>
    <rect x="60" y="6" width="14" height="30" rx="5" fill="${LIME}"/><rect x="126" y="6" width="14" height="30" rx="5" fill="${LIME}"/>
    <rect x="58" y="36" width="84" height="50" rx="9" fill="${SKY}" opacity=".9"/><rect x="62" y="40" width="76" height="42" rx="6" fill="${INK}" opacity=".25"/>
    <rect x="58" y="96" width="38" height="36" rx="9" fill="${INK}"/><rect x="104" y="96" width="38" height="36" rx="9" fill="${INK}"/>
    <rect x="58" y="140" width="84" height="30" rx="9" fill="${INK}"/><path d="M66 155h68" stroke="${LIME}" stroke-width="3" stroke-dasharray="5 5" stroke-linecap="round"/>`,

  freshener: `<path d="M84 36c-8-8 8-12 0-22M104 42c-8-8 8-12 0-22M124 36c-8-8 8-12 0-22" fill="none" stroke="${SKY}" stroke-width="4" stroke-linecap="round"/>
    <rect x="62" y="66" width="76" height="98" rx="18" fill="${INK}"/><rect x="74" y="50" width="52" height="24" rx="8" fill="${LIME}"/>
    <rect x="78" y="94" width="44" height="44" rx="12" fill="${INK2}"/><path d="M100 144c-12-8-14-20 0-34 14 14 12 26 0 34z" fill="${LIME}" transform="translate(0 -6) scale(1 .8) translate(0 18)"/>
    <rect x="52" y="150" width="96" height="12" rx="6" fill="${INK2}" opacity="0"/>`,

  vacuum: `<rect x="62" y="22" width="76" height="62" rx="20" fill="${INK}"/><rect x="88" y="34" width="24" height="10" rx="5" fill="${LIME}"/>
    <rect x="58" y="78" width="84" height="62" rx="16" fill="${SKY}"/><rect x="58" y="78" width="84" height="12" fill="${INK2}"/>
    <circle cx="82" cy="116" r="4" fill="${INK2}" opacity=".55"/><circle cx="104" cy="122" r="5" fill="${INK2}" opacity=".55"/><circle cx="120" cy="108" r="3.5" fill="${INK2}" opacity=".55"/>
    <path d="M70 140h60l22 36H48z" fill="${INK2}"/><rect x="48" y="172" width="104" height="8" rx="4" fill="${INK}"/><rect x="62" y="156" width="76" height="5" rx="2.5" fill="${LIME}"/>`,

  cloth: `<rect x="36" y="112" width="128" height="60" rx="12" fill="${SKY}"/><rect x="42" y="82" width="128" height="60" rx="12" fill="${LIME}"/><rect x="30" y="50" width="128" height="60" rx="12" fill="${WHITE}"/>
    <rect x="38" y="58" width="112" height="44" rx="8" fill="none" stroke="${GREY}" stroke-width="3" stroke-dasharray="7 6"/>
    <rect x="48" y="92" width="112" height="44" rx="8" fill="none" stroke="${INK}" stroke-width="2.500" stroke-dasharray="7 6" opacity=".35"/>
    <circle cx="136" cy="80" r="8" fill="${LIME}"/>`,

  keycase: `<circle cx="100" cy="30" r="17" fill="none" stroke="${GREY}" stroke-width="6"/>
    <rect x="64" y="46" width="72" height="132" rx="36" fill="${INK}"/><rect x="72" y="54" width="56" height="116" rx="28" fill="${INK2}"/>
    <circle cx="100" cy="84" r="13" fill="${LIME}"/><rect x="84" y="108" width="32" height="14" rx="7" fill="${INK}"/><rect x="84" y="130" width="32" height="14" rx="7" fill="${INK}"/>
    <rect x="90" y="152" width="20" height="6" rx="3" fill="${SKY}"/>`,

  glove: `<rect x="62" y="64" width="76" height="100" rx="32" fill="${INK}"/>
    <rect x="30" y="98" width="46" height="26" rx="13" fill="${INK2}" transform="rotate(-32 53 111)"/>
    <rect x="60" y="148" width="80" height="30" rx="10" fill="${LIME}"/>
    <path d="M82 84v34M100 78v40M118 84v34" stroke="${INK2}" stroke-width="5" stroke-linecap="round"/>
    <path d="M74 132h52" stroke="${SKY}" stroke-width="4" stroke-dasharray="2 7" stroke-linecap="round"/>`,

  hammer: `<g transform="rotate(35 100 100)"><rect x="88" y="44" width="24" height="124" rx="11" fill="${INK2}"/><rect x="88" y="104" width="24" height="14" fill="${LIME}"/>
    <rect x="62" y="30" width="76" height="26" rx="9" fill="${INK}"/><path d="M62 43 44 43 62 36z" fill="${INK}"/><path d="M138 36 160 43 138 50z" fill="${GREY}"/>
    <circle cx="100" cy="160" r="6" fill="none" stroke="${GREY}" stroke-width="3"/></g>
    <path d="M44 150h30M52 164h22" stroke="${SKY}" stroke-width="4" stroke-linecap="round"/>`,

  lantern: `<path d="M74 70c0-24 52-24 52 0" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>
    <rect x="52" y="68" width="96" height="100" rx="18" fill="${INK}"/><rect x="62" y="80" width="76" height="46" rx="10" fill="${LIME}"/>
    <rect x="74" y="138" width="52" height="14" rx="7" fill="${INK2}"/><circle cx="100" cy="103" r="12" fill="${WHITE}" opacity=".85"/>
    <path d="M30 100H14M32 76l-12-8M32 124l-12 8M170 100h16M168 76l12-8M168 124l12 8" stroke="${SKY}" stroke-width="4" stroke-linecap="round"/>`,

  gauge: `<rect x="90" y="140" width="20" height="40" rx="6" fill="${INK2}"/><rect x="84" y="170" width="32" height="12" rx="4" fill="${INK}"/>
    <circle cx="100" cy="86" r="62" fill="${INK}"/><circle cx="100" cy="86" r="50" fill="${WHITE}"/>
    <path d="M56 106a50 50 0 0 1 88 0" fill="none" stroke="${GREY}" stroke-width="8" stroke-linecap="round"/>
    <path d="M56 106a50 50 0 0 1 30-42" fill="none" stroke="${LIME}" stroke-width="8" stroke-linecap="round"/>
    <path d="M100 90l24-30" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><circle cx="100" cy="90" r="8" fill="${INK}"/>`,
};

export function productArt(kind, i = 0) {
  // i — номер слайда галереи: другой масштаб/сдвиг, чтобы слайды отличались
  const tf = ['', 'translate(-30 -34) scale(1.35)', 'translate(14 18) scale(.86) rotate(-6 100 100)'][i % 3];
  return `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true"><g transform="${tf}">${ART[kind] || ART.holder}</g></svg>`;
}
