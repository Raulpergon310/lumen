// Jellyfin stores the countries as its metadata providers write them, in English. In Spanish for the filter;
// one that isn't here shows as it comes.
const ES = {
  'United States of America': 'Estados Unidos', 'United States': 'Estados Unidos', USA: 'Estados Unidos', US: 'Estados Unidos',
  'United Kingdom': 'Reino Unido', UK: 'Reino Unido', GB: 'Reino Unido', Spain: 'España', France: 'Francia', Germany: 'Alemania',
  Italy: 'Italia', Japan: 'Japón', 'South Korea': 'Corea del Sur', 'Korea, Republic of': 'Corea del Sur', 'North Korea': 'Corea del Norte',
  China: 'China', 'Hong Kong': 'Hong Kong', Taiwan: 'Taiwán', India: 'India', Canada: 'Canadá', Mexico: 'México', Argentina: 'Argentina',
  Brazil: 'Brasil', Chile: 'Chile', Colombia: 'Colombia', Peru: 'Perú', Uruguay: 'Uruguay', Venezuela: 'Venezuela', Cuba: 'Cuba',
  'Dominican Republic': 'República Dominicana', 'Puerto Rico': 'Puerto Rico', Australia: 'Australia', 'New Zealand': 'Nueva Zelanda',
  Ireland: 'Irlanda', Portugal: 'Portugal', Belgium: 'Bélgica', Netherlands: 'Países Bajos', Luxembourg: 'Luxemburgo',
  Switzerland: 'Suiza', Austria: 'Austria', Denmark: 'Dinamarca', Sweden: 'Suecia', Norway: 'Noruega', Finland: 'Finlandia',
  Iceland: 'Islandia', Poland: 'Polonia', 'Czech Republic': 'República Checa', Czechia: 'República Checa', Czechoslovakia: 'Checoslovaquia',
  Slovakia: 'Eslovaquia', Slovenia: 'Eslovenia', Hungary: 'Hungría', Romania: 'Rumanía', Bulgaria: 'Bulgaria', Greece: 'Grecia',
  Turkey: 'Turquía', Croatia: 'Croacia', Serbia: 'Serbia', 'Bosnia and Herzegovina': 'Bosnia y Herzegovina', Montenegro: 'Montenegro',
  Macedonia: 'Macedonia', Yugoslavia: 'Yugoslavia', Russia: 'Rusia', 'Soviet Union': 'Unión Soviética', Ukraine: 'Ucrania',
  Estonia: 'Estonia', Latvia: 'Letonia', Lithuania: 'Lituania', Malta: 'Malta', Cyprus: 'Chipre', Israel: 'Israel', Lebanon: 'Líbano',
  Jordan: 'Jordania', Egypt: 'Egipto', Morocco: 'Marruecos', Tunisia: 'Túnez', Algeria: 'Argelia', 'South Africa': 'Sudáfrica',
  Nigeria: 'Nigeria', Senegal: 'Senegal', Kenya: 'Kenia', 'United Arab Emirates': 'Emiratos Árabes Unidos', 'Saudi Arabia': 'Arabia Saudí',
  Qatar: 'Catar', Iran: 'Irán', Iraq: 'Irak', Syria: 'Siria', Pakistan: 'Pakistán', Bangladesh: 'Bangladés', Thailand: 'Tailandia',
  Vietnam: 'Vietnam', Cambodia: 'Camboya', Indonesia: 'Indonesia', Malaysia: 'Malasia', Singapore: 'Singapur', Philippines: 'Filipinas',
  Bahamas: 'Bahamas', Bolivia: 'Bolivia', Ecuador: 'Ecuador', Paraguay: 'Paraguay', Panama: 'Panamá', 'Costa Rica': 'Costa Rica',
  Guatemala: 'Guatemala', Georgia: 'Georgia', Armenia: 'Armenia', Kazakhstan: 'Kazajistán', Mongolia: 'Mongolia',
  'French Polynesia': 'Polinesia Francesa', 'Palestinian Territory': 'Palestina',
};

export const countryName = (c) => ES[c] || c;
// Where a title is from. Co-productions list every country that put money in, the main one first: only that
// one counts. Some lists come in alphabetical order instead, which says nothing: then they all count.
export function countriesOf(item) {
  const all = (item.ProductionLocations || []).map((c) => c.trim()).filter(Boolean);
  const alphabetical = all.every((c, i) => !i || all[i - 1] <= c);
  return [...new Set((alphabetical ? all : all.slice(0, 1)).map(countryName))];
}
