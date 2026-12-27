/* Offbeat — game logic (pure functions; no DOM). Loaded by the page and by Node tests. */
(function (root) {
  'use strict';

  /* ---------- name folding ---------- */
  function fold(s) {
    return String(s || '')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/['’`.]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\bst\b/g, 'saint')
      .trim().replace(/\s+/g, ' ')
      .replace(/^the /, '');
  }

  /* ---------- aliases: variant -> name exactly as it appears in the game ---------- */
  var ALIASES = [
    ['United States', ['USA', 'US', 'U.S.', 'U.S.A.', 'America', 'United States of America']],
    ['United Kingdom', ['UK', 'U.K.', 'Britain', 'Great Britain', 'United Kingdom of Great Britain and Northern Ireland']],
    ['United Arab Emirates', ['UAE', 'Emirates']],
    ['Democratic Republic of the Congo', ['DRC', 'DR Congo', 'Congo Kinshasa', 'Congo-Kinshasa', 'Democratic Republic of Congo', 'Congo Democratic Republic', 'Congo, Democratic Republic of the', 'Zaire']],
    ['Republic of the Congo', ['Republic of Congo', 'Congo Brazzaville', 'Congo-Brazzaville', 'Congo Republic', 'Congo, Republic of the']],
    ['Czech Republic', ['Czechia']],
    ['Ivory Coast', ["Cote d'Ivoire", "Côte d'Ivoire", 'Cote divoire']],
    ['Cape Verde', ['Cabo Verde']],
    ['Timor-Leste', ['East Timor', 'Timor Leste']],
    ['Myanmar', ['Burma']],
    ['Eswatini', ['Swaziland', 'Kingdom of Eswatini']],
    ['Turkey', ['Turkiye', 'Türkiye']],
    ['North Macedonia', ['Macedonia']],
    ['Netherlands', ['Holland']],
    ['Vatican City', ['Vatican', 'Holy See', 'Vatican City State']],
    ['Palestine', ['State of Palestine']],
    ['Russia', ['Russian Federation']],
    ['South Korea', ['Republic of Korea', 'Korea South', 'Korea Republic']],
    ['North Korea', ['DPRK', "Democratic People's Republic of Korea", 'Korea North']],
    ['Taiwan', ['Republic of China', 'ROC']],
    ['Laos', ['Lao', 'Lao PDR']],
    ['Brunei', ['Brunei Darussalam']],
    ['Bosnia and Herzegovina', ['Bosnia', 'Bosnia Herzegovina', 'BiH']],
    ['Trinidad and Tobago', ['Trinidad']],
    ['Saint Kitts and Nevis', ['St Kitts', 'Saint Kitts', 'St Kitts and Nevis', 'Saint Christopher and Nevis']],
    ['Saint Lucia', ['St Lucia']],
    ['Saint Vincent and the Grenadines', ['St Vincent', 'Saint Vincent', 'St Vincent and the Grenadines']],
    ['Antigua and Barbuda', ['Antigua']],
    ['Federated States of Micronesia', ['Micronesia', 'FSM']],
    ['Northern Cyprus', ['North Cyprus', 'TRNC', 'Turkish Republic of Northern Cyprus']],
    ['Kyrgyzstan', ['Kyrgyz Republic', 'Kirghizia']],
    ['Slovakia', ['Slovak Republic']],
    ['Ireland', ['Republic of Ireland', 'Eire']]
  ];
  /* bare names that fit more than one state: ask which one */
  var AMBIGUOUS = {
    'congo': ['Democratic Republic of the Congo', 'Republic of the Congo'],
    'korea': ['North Korea', 'South Korea']
  };

  /* ---------- prepare states ---------- */
  function prepare(rawStates) {
    return rawStates.map(function (s) {
      var short = fold(s.short);
      var L = short.replace(/[^a-z]/g, '');
      return Object.assign({}, s, {
        L: L,
        words: short.split(' '),
        nameWords: fold(s.name).split(' '),                 // as displayed, so "The Gambia" is two words
        playable: !s.noShape
      });
    });
  }

  /* ---------- name index + resolving ---------- */
  function buildIndex(states) {
    var keys = new Map();           // folded name -> state
    var byName = new Map();
    states.forEach(function (s) { byName.set(s.name, s); });
    function add(k, s) { k = fold(k); if (k && !keys.has(k)) keys.set(k, s); }
    states.forEach(function (s) { add(s.name, s); add(s.short, s); });
    ALIASES.forEach(function (a) {
      var s = byName.get(a[0]); if (!s) return;
      a[1].forEach(function (v) { add(v, s); });
    });
    // Wikipedia's own "Name, qualifier" forms are covered by the aliases above
    return { keys: keys, byName: byName };
  }

  /* Optimal-string-alignment distance (counts an adjacent swap as 1) */
  function osa(a, b) {
    var al = a.length, bl = b.length;
    if (!al) return bl; if (!bl) return al;
    var d = [], i, j;
    for (i = 0; i <= al; i++) { d[i] = [i]; }
    for (j = 0; j <= bl; j++) { d[0][j] = j; }
    for (i = 1; i <= al; i++) {
      for (j = 1; j <= bl; j++) {
        var c = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[al][bl];
  }

  /* result: {status:'empty'|'ok'|'ambiguous'|'unknown'|'noshape', state?, options?, suggestions?, corrected?} */
  function resolve(input, index) {
    var f = fold(input);
    if (!f) return { status: 'empty' };
    if (!index.el && AMBIGUOUS[f]) return { status: 'ambiguous', options: AMBIGUOUS[f] };
    var hit = index.keys.get(f);
    if (hit) return hit.noShape ? { status: 'noshape', state: hit } : { status: 'ok', state: hit, corrected: hit.name !== input.trim() && fold(hit.name) !== f };
    /* partial name typed ("united", "dominican"): suggest, never guess.
       Exception: one or two letters short of exactly one name ("Nigeri") is a typo. */
    var partial = [], partialKeys = [];
    index.keys.forEach(function (s, k) {
      if (k.indexOf(f) === 0) { partialKeys.push(k); if (partial.indexOf(s.name) < 0) partial.push(s.name); }
    });
    if (partial.length === 1 && f.length >= 5 && partialKeys.every(function (k) { return k.length - f.length <= 2; })) {
      var ps = index.keys.get(partialKeys[0]);
      return ps.noShape ? { status: 'noshape', state: ps } : { status: 'ok', state: ps, corrected: true };
    }
    if (partial.length) return { status: 'unknown', suggestions: partial.slice(0, 4) };
    /* typo tolerance: 4 letters -> suggest only; 5-9 -> 1 edit; 10+ -> 2 edits */
    var t = f.length >= 10 ? 2 : f.length >= 4 ? 1 : 0;
    if (t) {
      var best = 99, cands = [];
      index.keys.forEach(function (s, k) {
        if (Math.abs(k.length - f.length) > t) return;
        var dd = osa(f, k);
        if (dd <= t) {
          if (dd < best) { best = dd; cands = [s]; }
          else if (dd === best && cands.indexOf(s) < 0) cands.push(s);
        }
      });
      if (cands.length === 1 && f.length >= 5) {
        var s = cands[0];
        return s.noShape ? { status: 'noshape', state: s } : { status: 'ok', state: s, corrected: true };
      }
      if (cands.length >= 1) return { status: 'unknown', suggestions: cands.slice(0, 4).map(function (c) { return c.name; }) };
    }
    return { status: 'unknown', suggestions: [] };
  }

  /* ---------- prompts ---------- */
  var VOWELS = 'aeiou';
  /* ---------- curated groups (names match Wikipedia list names used in game.json) ---------- */
  function L(s) { return s.split('|'); }
  var G = {
    nato: L('Albania|Belgium|Bulgaria|Canada|Croatia|Czech Republic|Denmark|Estonia|Finland|France|Germany|Greece|Hungary|Iceland|Italy|Latvia|Lithuania|Luxembourg|Montenegro|Netherlands|North Macedonia|Norway|Poland|Portugal|Romania|Slovakia|Slovenia|Spain|Sweden|Turkey|United Kingdom|United States'),
    eu: L('Austria|Belgium|Bulgaria|Croatia|Cyprus|Czech Republic|Denmark|Estonia|Finland|France|Germany|Greece|Hungary|Ireland|Italy|Latvia|Lithuania|Luxembourg|Malta|Netherlands|Poland|Portugal|Romania|Slovakia|Slovenia|Spain|Sweden'),
    euro: L('Austria|Belgium|Bulgaria|Croatia|Cyprus|Estonia|Finland|France|Germany|Greece|Ireland|Italy|Latvia|Lithuania|Luxembourg|Malta|Netherlands|Portugal|Slovakia|Slovenia|Spain'),
    schengen: L('Austria|Belgium|Bulgaria|Croatia|Czech Republic|Denmark|Estonia|Finland|France|Germany|Greece|Hungary|Iceland|Italy|Latvia|Liechtenstein|Lithuania|Luxembourg|Malta|Netherlands|Norway|Poland|Portugal|Romania|Slovakia|Slovenia|Spain|Sweden|Switzerland'),
    g7: L('Canada|France|Germany|Italy|Japan|United Kingdom|United States'),
    g20: L('Argentina|Australia|Brazil|Canada|China|France|Germany|India|Indonesia|Italy|Japan|Mexico|Russia|Saudi Arabia|South Africa|South Korea|Turkey|United Kingdom|United States'),
    brics: L('Brazil|China|Egypt|Ethiopia|India|Indonesia|Iran|Russia|Saudi Arabia|South Africa|United Arab Emirates'),
    opec: L('Algeria|Republic of the Congo|Equatorial Guinea|Gabon|Iran|Iraq|Kuwait|Libya|Nigeria|Saudi Arabia|Venezuela'),
    asean: L('Brunei|Cambodia|Indonesia|Laos|Malaysia|Myanmar|Philippines|Singapore|Thailand|Timor-Leste|Vietnam'),
    arab: L('Algeria|Bahrain|Comoros|Djibouti|Egypt|Iraq|Jordan|Kuwait|Lebanon|Libya|Mauritania|Morocco|Oman|Palestine|Qatar|Saudi Arabia|Somalia|Sudan|Syria|Tunisia|United Arab Emirates|Yemen'),
    commonwealth: L('Antigua and Barbuda|Australia|The Bahamas|Bangladesh|Barbados|Belize|Botswana|Brunei|Cameroon|Canada|Cyprus|Dominica|Eswatini|Fiji|Gabon|The Gambia|Ghana|Grenada|Guyana|India|Jamaica|Kenya|Kiribati|Lesotho|Malawi|Malaysia|Maldives|Malta|Mauritius|Mozambique|Namibia|Nauru|New Zealand|Nigeria|Pakistan|Papua New Guinea|Rwanda|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Samoa|Seychelles|Sierra Leone|Singapore|Solomon Islands|South Africa|Sri Lanka|Tanzania|Togo|Tonga|Trinidad and Tobago|Tuvalu|Uganda|United Kingdom|Vanuatu|Zambia'),
    oecd: L('Australia|Austria|Belgium|Canada|Chile|Colombia|Costa Rica|Czech Republic|Denmark|Estonia|Finland|France|Germany|Greece|Hungary|Iceland|Ireland|Israel|Italy|Japan|South Korea|Latvia|Lithuania|Luxembourg|Mexico|Netherlands|New Zealand|Norway|Poland|Portugal|Slovakia|Slovenia|Spain|Sweden|Switzerland|Turkey|United Kingdom|United States'),
    caricom: L('Antigua and Barbuda|The Bahamas|Barbados|Belize|Dominica|Grenada|Guyana|Haiti|Jamaica|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Suriname|Trinidad and Tobago'),
    unsc5: L('China|France|Russia|United Kingdom|United States'),
    notun: L('Palestine|Vatican City|Cook Islands|Kosovo|Niue|Northern Cyprus|Somaliland|Taiwan'),
    wcm: L('Argentina|Brazil|Canada|Chile|France|Germany|Italy|Japan|Mexico|Qatar|Russia|South Africa|South Korea|Spain|Sweden|Switzerland|United Kingdom|United States|Uruguay'),
    wcw: L('Australia|Canada|China|France|Germany|New Zealand|Sweden|United States'),
    oly_s: L('Australia|Belgium|Brazil|Canada|China|Finland|France|Germany|Greece|Italy|Japan|Mexico|Netherlands|Russia|South Korea|Spain|Sweden|United Kingdom|United States'),
    oly_w: L('Austria|Bosnia and Herzegovina|Canada|China|France|Germany|Italy|Japan|Norway|Russia|South Korea|Switzerland|United States'),
    rwc: L('Australia|France|Ireland|Japan|New Zealand|South Africa|United Kingdom'),
    landlocked: L('Afghanistan|Andorra|Armenia|Austria|Azerbaijan|Belarus|Bhutan|Bolivia|Botswana|Burkina Faso|Burundi|Central African Republic|Chad|Czech Republic|Eswatini|Ethiopia|Hungary|Kazakhstan|Kosovo|Kyrgyzstan|Laos|Lesotho|Liechtenstein|Luxembourg|Malawi|Mali|Moldova|Mongolia|Nepal|Niger|North Macedonia|Paraguay|Rwanda|San Marino|Serbia|Slovakia|South Sudan|Switzerland|Tajikistan|Turkmenistan|Uganda|Uzbekistan|Vatican City|Zambia|Zimbabwe'),
    island: L('Antigua and Barbuda|The Bahamas|Bahrain|Barbados|Cape Verde|Comoros|Cook Islands|Cuba|Cyprus|Dominica|Fiji|Grenada|Iceland|Jamaica|Japan|Kiribati|Madagascar|Maldives|Malta|Marshall Islands|Mauritius|Federated States of Micronesia|Nauru|New Zealand|Niue|Palau|Philippines|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Samoa|São Tomé and Príncipe|Seychelles|Singapore|Solomon Islands|Sri Lanka|Taiwan|Tonga|Trinidad and Tobago|Tuvalu|Vanuatu'),
    africa: L('Algeria|Angola|Benin|Botswana|Burkina Faso|Burundi|Cameroon|Cape Verde|Central African Republic|Chad|Comoros|Democratic Republic of the Congo|Republic of the Congo|Djibouti|Egypt|Equatorial Guinea|Eritrea|Eswatini|Ethiopia|Gabon|The Gambia|Ghana|Guinea|Guinea-Bissau|Ivory Coast|Kenya|Lesotho|Liberia|Libya|Madagascar|Malawi|Mali|Mauritania|Mauritius|Morocco|Mozambique|Namibia|Niger|Nigeria|Rwanda|São Tomé and Príncipe|Senegal|Seychelles|Sierra Leone|Somalia|Somaliland|South Africa|South Sudan|Sudan|Tanzania|Togo|Tunisia|Uganda|Zambia|Zimbabwe'),
    europe: L('Albania|Andorra|Armenia|Austria|Azerbaijan|Belarus|Belgium|Bosnia and Herzegovina|Bulgaria|Croatia|Cyprus|Czech Republic|Denmark|Estonia|Finland|France|Georgia|Germany|Greece|Hungary|Iceland|Ireland|Italy|Kazakhstan|Kosovo|Latvia|Liechtenstein|Lithuania|Luxembourg|Malta|Moldova|Monaco|Montenegro|Netherlands|North Macedonia|Norway|Poland|Portugal|Romania|Russia|San Marino|Serbia|Slovakia|Slovenia|Spain|Sweden|Switzerland|Turkey|Ukraine|United Kingdom|Vatican City'),
    asia: L('Afghanistan|Armenia|Azerbaijan|Bahrain|Bangladesh|Bhutan|Brunei|Cambodia|China|Cyprus|Georgia|India|Indonesia|Iran|Iraq|Israel|Japan|Jordan|Kazakhstan|Kuwait|Kyrgyzstan|Laos|Lebanon|Malaysia|Maldives|Mongolia|Myanmar|Nepal|North Korea|Northern Cyprus|Oman|Pakistan|Palestine|Philippines|Qatar|Russia|Saudi Arabia|Singapore|South Korea|Sri Lanka|Syria|Taiwan|Tajikistan|Thailand|Timor-Leste|Turkey|Turkmenistan|United Arab Emirates|Uzbekistan|Vietnam|Yemen'),
    oceania: L('Australia|Cook Islands|Fiji|Kiribati|Marshall Islands|Federated States of Micronesia|Nauru|New Zealand|Niue|Palau|Papua New Guinea|Samoa|Solomon Islands|Tonga|Tuvalu|Vanuatu'),
    namerica: L('Antigua and Barbuda|The Bahamas|Barbados|Belize|Canada|Costa Rica|Cuba|Dominica|Dominican Republic|El Salvador|Grenada|Guatemala|Haiti|Honduras|Jamaica|Mexico|Nicaragua|Panama|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Trinidad and Tobago|United States'),
    samerica: L('Argentina|Bolivia|Brazil|Chile|Colombia|Ecuador|Guyana|Paraguay|Peru|Suriname|Uruguay|Venezuela'),
    scandinavia: L('Denmark|Norway|Sweden'),
    nordic: L('Denmark|Finland|Iceland|Norway|Sweden'),
    baltics: L('Estonia|Latvia|Lithuania'),
    benelux: L('Belgium|Luxembourg|Netherlands'),
    balkans: L('Albania|Bosnia and Herzegovina|Bulgaria|Croatia|Greece|Kosovo|Montenegro|North Macedonia|Romania|Serbia|Slovenia'),
    caribbean: L('Antigua and Barbuda|The Bahamas|Barbados|Cuba|Dominica|Dominican Republic|Grenada|Haiti|Jamaica|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Trinidad and Tobago'),
    central_am: L('Belize|Costa Rica|El Salvador|Guatemala|Honduras|Nicaragua|Panama'),
    mideast: L('Bahrain|Cyprus|Egypt|Iran|Iraq|Israel|Jordan|Kuwait|Lebanon|Oman|Palestine|Qatar|Saudi Arabia|Syria|Turkey|United Arab Emirates|Yemen'),
    seasia: L('Brunei|Cambodia|Indonesia|Laos|Malaysia|Myanmar|Philippines|Singapore|Thailand|Timor-Leste|Vietnam'),
    southasia: L('Afghanistan|Bangladesh|Bhutan|India|Maldives|Nepal|Pakistan|Sri Lanka'),
    eastasia: L('China|Japan|Mongolia|North Korea|South Korea|Taiwan'),
    centralasia: L('Kazakhstan|Kyrgyzstan|Tajikistan|Turkmenistan|Uzbekistan'),
    caucasus: L('Armenia|Azerbaijan|Georgia'),
    westafrica: L('Benin|Burkina Faso|Cape Verde|The Gambia|Ghana|Guinea|Guinea-Bissau|Ivory Coast|Liberia|Mali|Mauritania|Niger|Nigeria|Senegal|Sierra Leone|Togo'),
    northafrica: L('Algeria|Egypt|Libya|Morocco|Sudan|Tunisia'),
    melanesia: L('Fiji|Papua New Guinea|Solomon Islands|Vanuatu'),
    micronesia: L('Kiribati|Marshall Islands|Federated States of Micronesia|Nauru|Palau'),
    polynesia: L('Cook Islands|Niue|Samoa|Tonga|Tuvalu'),
    atlantic: L('Angola|Antigua and Barbuda|Argentina|The Bahamas|Barbados|Belgium|Belize|Benin|Brazil|Cameroon|Canada|Cape Verde|Colombia|Costa Rica|Cuba|Democratic Republic of the Congo|Denmark|Dominica|Dominican Republic|Equatorial Guinea|France|Gabon|The Gambia|Germany|Ghana|Grenada|Guatemala|Guinea|Guinea-Bissau|Guyana|Haiti|Honduras|Iceland|Ireland|Ivory Coast|Jamaica|Liberia|Mauritania|Mexico|Morocco|Namibia|Netherlands|Nicaragua|Nigeria|Norway|Panama|Portugal|Republic of the Congo|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|São Tomé and Príncipe|Senegal|Sierra Leone|South Africa|Spain|Suriname|Sweden|Togo|Trinidad and Tobago|United Kingdom|United States|Uruguay|Venezuela'),
    pacific: L('Australia|Brunei|Cambodia|Canada|Chile|China|Colombia|Cook Islands|Costa Rica|Ecuador|El Salvador|Fiji|Guatemala|Honduras|Indonesia|Japan|Kiribati|Malaysia|Marshall Islands|Mexico|Federated States of Micronesia|Nauru|New Zealand|Nicaragua|Niue|North Korea|Palau|Panama|Papua New Guinea|Peru|Philippines|Russia|Samoa|Singapore|Solomon Islands|South Korea|Taiwan|Thailand|Timor-Leste|Tonga|Tuvalu|United States|Vanuatu|Vietnam'),
    indian: L('Australia|Bahrain|Bangladesh|Comoros|Djibouti|India|Indonesia|Iran|Iraq|Kenya|Kuwait|Madagascar|Malaysia|Maldives|Mauritius|Mozambique|Myanmar|Oman|Pakistan|Qatar|Saudi Arabia|Seychelles|Singapore|Somalia|Somaliland|South Africa|Sri Lanka|Tanzania|Thailand|Timor-Leste|United Arab Emirates|Yemen'),
    arctic: L('Canada|Denmark|Norway|Russia|United States'),
    med: L('Albania|Algeria|Bosnia and Herzegovina|Croatia|Cyprus|Egypt|France|Greece|Israel|Italy|Lebanon|Libya|Malta|Monaco|Montenegro|Morocco|Northern Cyprus|Palestine|Slovenia|Spain|Syria|Tunisia|Turkey'),
    black: L('Bulgaria|Georgia|Romania|Russia|Turkey|Ukraine'),
    baltic: L('Denmark|Estonia|Finland|Germany|Latvia|Lithuania|Poland|Russia|Sweden'),
    caribsea: L('Antigua and Barbuda|Barbados|Belize|Colombia|Costa Rica|Cuba|Dominica|Dominican Republic|Grenada|Guatemala|Haiti|Honduras|Jamaica|Mexico|Nicaragua|Panama|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Trinidad and Tobago|Venezuela'),
    redsea: L('Djibouti|Egypt|Eritrea|Israel|Jordan|Saudi Arabia|Sudan|Yemen'),
    persian: L('Bahrain|Iran|Iraq|Kuwait|Oman|Qatar|Saudi Arabia|United Arab Emirates'),
    northsea: L('Belgium|Denmark|France|Germany|Netherlands|Norway|United Kingdom'),
    caspian: L('Azerbaijan|Iran|Kazakhstan|Russia|Turkmenistan')
  };
  var GROUP_PROMPTS = [
    // [id, text, neg, key]
    ['g-continent-africa', 'Name a country in *Africa*', "isn't in Africa", 'africa'],
    ['g-continent-asia', 'Name a country in *Asia*', "isn't in Asia", 'asia'],
    ['g-continent-europe', 'Name a country in *Europe*', "isn't in Europe", 'europe'],
    ['g-continent-oceania', 'Name a country in *Oceania*', "isn't in Oceania", 'oceania'],
    ['g-continent-na', 'Name a country in *North America* (incl. Central America and the Caribbean)', "isn't in North America", 'namerica'],
    ['g-continent-sa', 'Name a country in *South America*', "isn't in South America", 'samerica'],
    ['g-r-scandinavia', 'Name a *Scandinavian* country', "isn't Scandinavian", 'scandinavia'],
    ['g-r-nordic', 'Name a *Nordic* country', "isn't Nordic", 'nordic'],
    ['g-r-baltics', 'Name a *Baltic state*', "isn't a Baltic state", 'baltics'],
    ['g-r-benelux', 'Name a *Benelux* country', "isn't in Benelux", 'benelux'],
    ['g-r-balkans', 'Name a country in the *Balkans*', "isn't in the Balkans", 'balkans'],
    ['g-r-caribbean', 'Name a country in the *Caribbean*', "isn't in the Caribbean", 'caribbean'],
    ['g-r-centralam', 'Name a country in *Central America*', "isn't in Central America", 'central_am'],
    ['g-r-mideast', 'Name a country in the *Middle East*', "isn't in the Middle East", 'mideast'],
    ['g-r-seasia', 'Name a country in *Southeast Asia*', "isn't in Southeast Asia", 'seasia'],
    ['g-r-southasia', 'Name a country in *South Asia*', "isn't in South Asia", 'southasia'],
    ['g-r-eastasia', 'Name a country in *East Asia*', "isn't in East Asia", 'eastasia'],
    ['g-r-centralasia', 'Name a country in *Central Asia*', "isn't in Central Asia", 'centralasia'],
    ['g-r-caucasus', 'Name a country in the *Caucasus*', "isn't in the Caucasus", 'caucasus'],
    ['g-r-westafrica', 'Name a country in *West Africa*', "isn't in West Africa", 'westafrica'],
    ['g-r-northafrica', 'Name a country in *North Africa*', "isn't in North Africa", 'northafrica'],
    ['g-r-melanesia', 'Name a country in *Melanesia*', "isn't in Melanesia", 'melanesia'],
    ['g-r-micronesia', 'Name a country in *Micronesia*', "isn't in Micronesia", 'micronesia'],
    ['g-r-polynesia', 'Name a country in *Polynesia*', "isn't in Polynesia", 'polynesia'],
    ['g-o-nato', 'Name a member of *NATO*', "isn't a NATO member", 'nato'],
    ['g-o-eu', 'Name a member of the *European Union*', "isn't an EU member", 'eu'],
    ['g-o-euro', 'Name a country that uses the *euro* as an EU member (eurozone)', "isn't in the eurozone", 'euro'],
    ['g-o-schengen', 'Name a country in the *Schengen Area*', "isn't in the Schengen Area", 'schengen'],
    ['g-o-g7', 'Name a member of the *G7*', "isn't in the G7", 'g7'],
    ['g-o-g20', 'Name a country in the *G20*', "isn't in the G20", 'g20'],
    ['g-o-brics', 'Name a full member of *BRICS*', "isn't a full BRICS member", 'brics'],
    ['g-o-opec', 'Name a member of *OPEC*', "isn't an OPEC member", 'opec'],
    ['g-o-asean', 'Name a member of *ASEAN*', "isn't an ASEAN member", 'asean'],
    ['g-o-arab', 'Name a member of the *Arab League*', "isn't in the Arab League", 'arab'],
    ['g-o-commonwealth', 'Name a member of the *Commonwealth of Nations*', "isn't in the Commonwealth", 'commonwealth'],
    ['g-o-oecd', 'Name a member of the *OECD*', "isn't an OECD member", 'oecd'],
    ['g-o-caricom', 'Name a member of *CARICOM*', "isn't in CARICOM", 'caricom'],
    ['g-o-unsc', 'Name a *permanent member of the UN Security Council*', "isn't a permanent Security Council member", 'unsc5'],
    ['g-o-notun', 'Name a country that is *not a UN member*', "is a UN member", 'notun'],
    ['g-h-wcm', 'Name a country that has hosted the *men\'s FIFA World Cup*', "hasn't hosted the men's World Cup", 'wcm'],
    ['g-h-wcw', 'Name a country that has hosted the *women\'s FIFA World Cup*', "hasn't hosted the women's World Cup", 'wcw'],
    ['g-h-oly-s', 'Name a country that has hosted the *Summer Olympics*', "hasn't hosted the Summer Olympics", 'oly_s'],
    ['g-h-oly-w', 'Name a country that has hosted the *Winter Olympics*', "hasn't hosted the Winter Olympics", 'oly_w'],
    ['g-h-rwc', 'Name a country that has hosted the *Rugby World Cup*', "hasn't hosted the Rugby World Cup", 'rwc'],
    ['g-c-atlantic', 'Name a country with a coastline on the *Atlantic Ocean*', "has no Atlantic coastline", 'atlantic'],
    ['g-c-pacific', 'Name a country with a coastline on the *Pacific Ocean*', "has no Pacific coastline", 'pacific'],
    ['g-c-indian', 'Name a country with a coastline on the *Indian Ocean*', "has no Indian Ocean coastline", 'indian'],
    ['g-c-arctic', 'Name a country with a coastline on the *Arctic Ocean*', "has no Arctic coastline", 'arctic'],
    ['g-c-med', 'Name a country with a coastline on the *Mediterranean Sea*', "has no Mediterranean coastline", 'med'],
    ['g-c-black', 'Name a country with a coastline on the *Black Sea*', "has no Black Sea coastline", 'black'],
    ['g-c-baltic', 'Name a country with a coastline on the *Baltic Sea*', "has no Baltic coastline", 'baltic'],
    ['g-c-carib', 'Name a country with a coastline on the *Caribbean Sea*', "has no Caribbean coastline", 'caribsea'],
    ['g-c-red', 'Name a country with a coastline on the *Red Sea*', "has no Red Sea coastline", 'redsea'],
    ['g-c-persian', 'Name a country with a coastline on the *Persian Gulf*', "has no Persian Gulf coastline", 'persian'],
    ['g-c-north', 'Name a country with a coastline on the *North Sea*', "has no North Sea coastline", 'northsea'],
    ['g-c-caspian', 'Name a country with a coastline on the *Caspian Sea*', "has no Caspian coastline", 'caspian'],
    ['g-island', 'Name an *island country* (its whole territory is on islands)', "isn't an island country", 'island'],
    ['g-landlocked', 'Name a *landlocked* country', "isn't landlocked", 'landlocked']
  ];
  /* ---------- flags (colours present on the national flag, incl. main emblem-free design) ---------- */
  // R red, W white, B blue (any shade), G green, Y yellow/gold, K black, O orange
  var FLAG_COLORS = {
    'Afghanistan':'WK','Albania':'RK','Algeria':'GWR','Andorra':'BYR','Angola':'RKY','Antigua and Barbuda':'RKBWY','Argentina':'BWY','Armenia':'RBO','Australia':'BRW','Austria':'RW','Azerbaijan':'BRGW','The Bahamas':'BYK','Bahrain':'RW','Bangladesh':'GR','Barbados':'BYK','Belarus':'RGW','Belgium':'KYR','Belize':'BRW','Benin':'GYR','Bhutan':'YOW','Bolivia':'RYG','Bosnia and Herzegovina':'BYW','Botswana':'BWK','Brazil':'GYBW','Brunei':'YWKR','Bulgaria':'WGR','Burkina Faso':'RGY','Burundi':'RGW','Cambodia':'BRW','Cameroon':'GRY','Canada':'RW','Cape Verde':'BWRY','Central African Republic':'BWGYR','Chad':'BYR','Chile':'BWR','China':'RY','Colombia':'YBR','Comoros':'YWRBG','Democratic Republic of the Congo':'BYR','Republic of the Congo':'GYR','Costa Rica':'BWR','Croatia':'RWB','Cuba':'BWR','Cyprus':'WOG','Czech Republic':'WRB','Denmark':'RW','Djibouti':'BGWR','Dominica':'GYKWR','Dominican Republic':'BRW','Ecuador':'YBR','Egypt':'RWK','El Salvador':'BW','Equatorial Guinea':'GWRB','Eritrea':'GRBY','Estonia':'BKW','Eswatini':'BYRWK','Ethiopia':'GYRB','Fiji':'BRW','Finland':'WB','France':'BWR','Gabon':'GYB','The Gambia':'RBGW','Georgia':'WR','Germany':'KRY','Ghana':'RYGK','Greece':'BW','Grenada':'RYG','Guatemala':'BW','Guinea':'RYG','Guinea-Bissau':'RYGK','Guyana':'GWYKR','Haiti':'BR','Honduras':'BW','Hungary':'RWG','Iceland':'BWR','India':'OWGB','Indonesia':'RW','Iran':'GWR','Iraq':'RWKG','Ireland':'GWO','Israel':'WB','Italy':'GWR','Ivory Coast':'OWG','Jamaica':'GYK','Japan':'WR','Jordan':'KWGR','Kazakhstan':'BY','Kenya':'KRGW','Kiribati':'RBYW','Kuwait':'GWRK','Kyrgyzstan':'RY','Laos':'RBW','Latvia':'RW','Lebanon':'RWG','Lesotho':'BWGK','Liberia':'RWB','Libya':'RKGW','Liechtenstein':'BRY','Lithuania':'YGR','Luxembourg':'RWB','Madagascar':'WRG','Malawi':'KRG','Malaysia':'RWBY','Maldives':'RGW','Mali':'GYR','Malta':'WR','Marshall Islands':'BOW','Mauritania':'GYR','Mauritius':'RBYG','Mexico':'GWR','Federated States of Micronesia':'BW','Moldova':'BYR','Monaco':'RW','Mongolia':'RBY','Montenegro':'RY','Morocco':'RG','Mozambique':'GKYWR','Myanmar':'YGRW','Namibia':'BRGWY','Nauru':'BYW','Nepal':'RBW','Netherlands':'RWB','New Zealand':'BRW','Nicaragua':'BW','Niger':'OWG','Nigeria':'GW','North Korea':'BRW','North Macedonia':'RY','Norway':'RWB','Oman':'WRG','Pakistan':'GW','Palau':'BY','Panama':'RWB','Papua New Guinea':'RKYW','Paraguay':'RWB','Peru':'RW','Philippines':'BRWY','Poland':'WR','Portugal':'GRYWB','Qatar':'RW','Romania':'BYR','Russia':'WBR','Rwanda':'BYG','Saint Kitts and Nevis':'GRYKW','Saint Lucia':'BYKW','Saint Vincent and the Grenadines':'BYG','Samoa':'RBW','San Marino':'WB','São Tomé and Príncipe':'GYRK','Saudi Arabia':'GW','Senegal':'GYR','Serbia':'RBW','Seychelles':'BYRWG','Sierra Leone':'GWB','Singapore':'RW','Slovakia':'WBR','Slovenia':'WBR','Solomon Islands':'BGYW','Somalia':'BW','South Africa':'RBGYKW','South Korea':'WRBK','South Sudan':'KRGWBY','Spain':'RY','Sri Lanka':'YGOR','Sudan':'RWKG','Suriname':'GWRY','Sweden':'BY','Switzerland':'RW','Syria':'GWKR','Tajikistan':'RWGY','Tanzania':'GYKB','Thailand':'RWB','Timor-Leste':'RYKW','Togo':'GYRW','Tonga':'RW','Trinidad and Tobago':'RWK','Tunisia':'RW','Turkey':'RW','Turkmenistan':'GRW','Tuvalu':'BRWY','Uganda':'KYRW','Ukraine':'BY','United Arab Emirates':'GWKR','United Kingdom':'RWB','United States':'RWB','Uruguay':'WBY','Uzbekistan':'BWGR','Vanuatu':'RGKY','Venezuela':'YBR','Vietnam':'RY','Yemen':'RWK','Zambia':'GRKO','Zimbabwe':'GYRKW','Palestine':'KWGR','Vatican City':'YW','Cook Islands':'BRW','Kosovo':'BYW','Niue':'YRBW','Northern Cyprus':'RW','Somaliland':'GWR','Taiwan':'RBW'
  };
  var FLAG_COLOR_NAMES = { R: 'red', W: 'white', B: 'blue', G: 'green', Y: 'yellow', K: 'black', O: 'orange' };
  function flagNames(fn) { return Object.keys(FLAG_COLORS).filter(function (n) { return fn(FLAG_COLORS[n]); }); }
  Object.keys(FLAG_COLOR_NAMES).forEach(function (c) {
    var nm = FLAG_COLOR_NAMES[c];
    G['flag_' + c] = flagNames(function (s) { return s.indexOf(c) >= 0; });
    GROUP_PROMPTS.push(['g-f-' + nm, 'Name a country with *' + nm + '* in its flag', "doesn't have " + nm + ' in its flag', 'flag_' + c]);
    G['noflag_' + c] = flagNames(function (s) { return s.indexOf(c) < 0; });
    GROUP_PROMPTS.push(['g-f-no-' + nm, 'Name a country with *no ' + nm + '* in its flag', 'has ' + nm + ' in its flag', 'noflag_' + c]);
  });
  G.flag_rw = flagNames(function (s) { return s.length === 2 && s.indexOf('R') >= 0 && s.indexOf('W') >= 0; });
  GROUP_PROMPTS.push(['g-f-redwhite', 'Name a country whose flag is *only red and white*', "isn't only red and white", 'flag_rw']);
  G.flag_ryg = flagNames(function (s) { return /R/.test(s) && /Y/.test(s) && /G/.test(s); });
  GROUP_PROMPTS.push(['g-f-ryg', 'Name a country with *red, yellow and green* all in its flag', "doesn't have red, yellow and green", 'flag_ryg']);
  G.flag_c2 = flagNames(function (s) { return s.length === 2; });
  GROUP_PROMPTS.push(['g-f-two', 'Name a country whose flag uses *exactly two colours*', "doesn't use exactly two colours", 'flag_c2']);
  G.flag_c3 = flagNames(function (s) { return s.length === 3; });
  GROUP_PROMPTS.push(['g-f-three', 'Name a country whose flag uses *exactly three colours*', "doesn't use exactly three colours", 'flag_c3']);
  G.flag_c5 = flagNames(function (s) { return s.length >= 5; });
  GROUP_PROMPTS.push(['g-f-five', 'Name a country whose flag uses *five or more colours*', "uses fewer than five colours", 'flag_c5']);

  // symbols
  G.flag_star = L('Algeria|Australia|Azerbaijan|Bosnia and Herzegovina|Brazil|Burkina Faso|Burundi|Cameroon|Cape Verde|Central African Republic|Chile|China|Comoros|Cuba|Democratic Republic of the Congo|Djibouti|Dominica|Ethiopia|Federated States of Micronesia|Ghana|Grenada|Guinea-Bissau|Honduras|Israel|Jordan|Liberia|Libya|Malaysia|Marshall Islands|Mauritania|Morocco|Myanmar|Nauru|New Zealand|North Korea|Northern Cyprus|Pakistan|Panama|Papua New Guinea|Philippines|Saint Kitts and Nevis|Samoa|São Tomé and Príncipe|Senegal|Singapore|Solomon Islands|Somalia|Somaliland|South Sudan|Suriname|Syria|Togo|Tunisia|Turkey|Turkmenistan|Tuvalu|United States|Uzbekistan|Venezuela|Vietnam|Zimbabwe');
  GROUP_PROMPTS.push(['g-f-star', 'Name a country with a *star* on its flag', "has no star on its flag", 'flag_star']);
  G.flag_crescent = L('Algeria|Azerbaijan|Brunei|Comoros|Libya|Malaysia|Maldives|Mauritania|Pakistan|Singapore|Tunisia|Turkey|Turkmenistan|Uzbekistan|Northern Cyprus');
  GROUP_PROMPTS.push(['g-f-crescent', 'Name a country with a *crescent* on its flag', "has no crescent on its flag", 'flag_crescent']);
  G.flag_cross = L('Denmark|Finland|Iceland|Norway|Sweden|Switzerland|Greece|Tonga|United Kingdom|Australia|New Zealand|Fiji|Tuvalu|Cook Islands|Niue|Dominica|Georgia|Malta|Dominican Republic');
  GROUP_PROMPTS.push(['g-f-cross', 'Name a country with a *cross* on its flag (Union Jack included)', "has no cross on its flag", 'flag_cross']);
  G.flag_sun = L('Argentina|Antigua and Barbuda|Japan|Kazakhstan|Kiribati|Kyrgyzstan|Malawi|Namibia|Nepal|North Macedonia|Philippines|Rwanda|Taiwan|Uruguay');
  GROUP_PROMPTS.push(['g-f-sun', 'Name a country with a *sun* on its flag', "has no sun on its flag", 'flag_sun']);
  G.flag_bird = L('Albania|Dominica|Ecuador|Egypt|Fiji|Guatemala|Kazakhstan|Kiribati|Mexico|Moldova|Montenegro|Papua New Guinea|Serbia|Uganda|Zambia|Zimbabwe');
  GROUP_PROMPTS.push(['g-f-bird', 'Name a country with a *bird* on its flag', "has no bird on its flag", 'flag_bird']);
  G.flag_animal = L('Albania|Andorra|Bhutan|Dominica|Ecuador|Egypt|Fiji|Guatemala|Kazakhstan|Kiribati|Mexico|Moldova|Montenegro|Papua New Guinea|Serbia|Spain|Sri Lanka|Uganda|Vanuatu|Zambia|Zimbabwe');
  GROUP_PROMPTS.push(['g-f-animal', 'Name a country with an *animal* on its flag (birds, lions, a dragon...)', "has no animal on its flag", 'flag_animal']);
  G.flag_plant = L('Belize|Canada|Cyprus|Dominican Republic|Equatorial Guinea|Eritrea|Fiji|Guatemala|Haiti|Lebanon|Mexico|Nicaragua|Sri Lanka|Vanuatu');
  GROUP_PROMPTS.push(['g-f-plant', 'Name a country with a *plant, tree or leaf* on its flag', "has no plant on its flag", 'flag_plant']);
  G.flag_triangle = L('The Bahamas|Cuba|Czech Republic|Eritrea|Guyana|Jordan|Palestine|Philippines|South Sudan|Sudan|Timor-Leste|Vanuatu|Zimbabwe');
  GROUP_PROMPTS.push(['g-f-triangle', 'Name a country with a *triangle* on its flag', "has no triangle on its flag", 'flag_triangle']);

  /* ---------- history & major events ---------- */
  G.wwi = L('Australia|Austria|Belgium|Brazil|Bulgaria|Canada|China|Costa Rica|Cuba|France|Germany|Greece|Guatemala|Haiti|Honduras|Hungary|India|Italy|Japan|Liberia|Montenegro|New Zealand|Nicaragua|Panama|Portugal|Romania|Russia|Serbia|South Africa|Thailand|Turkey|United Kingdom|United States');
  GROUP_PROMPTS.push(['g-e-wwi', 'Name a country that *fought in World War I* (as a state, or as a dominion/colony of one)', "didn't fight in World War I", 'wwi']);
  G.axis = L('Germany|Italy|Japan|Hungary|Romania|Bulgaria|Finland|Thailand|Croatia|Slovakia');
  GROUP_PROMPTS.push(['g-e-axis', 'Name an *Axis power or Axis ally* in World War II (incl. puppet states Croatia and Slovakia)', "wasn't an Axis power or ally", 'axis']);
  G.nazi = L('Albania|Austria|Belarus|Belgium|Bosnia and Herzegovina|Croatia|Czech Republic|Denmark|Estonia|France|Greece|Hungary|Italy|Latvia|Lithuania|Luxembourg|Monaco|Montenegro|Netherlands|North Macedonia|Norway|Poland|Russia|Serbia|Slovakia|Slovenia|Tunisia|Ukraine');
  GROUP_PROMPTS.push(['g-e-nazi', 'Name a country (or its modern territory) *occupied or annexed by Nazi Germany*', "wasn't occupied or annexed by Nazi Germany", 'nazi']);
  G.japanocc = L('Brunei|Cambodia|China|Indonesia|Kiribati|Laos|Malaysia|Marshall Islands|Federated States of Micronesia|Myanmar|Nauru|North Korea|Palau|Papua New Guinea|Philippines|Singapore|Solomon Islands|South Korea|Taiwan|Timor-Leste|Vietnam');
  GROUP_PROMPTS.push(['g-e-japan', 'Name a country *occupied or ruled by Imperial Japan* before 1945', "wasn't occupied or ruled by Imperial Japan", 'japanocc']);
  G.ussr = L('Armenia|Azerbaijan|Belarus|Estonia|Georgia|Kazakhstan|Kyrgyzstan|Latvia|Lithuania|Moldova|Russia|Tajikistan|Turkmenistan|Ukraine|Uzbekistan');
  GROUP_PROMPTS.push(['g-e-ussr', 'Name a former *Soviet republic*', "wasn't a Soviet republic", 'ussr']);
  G.roman = L('Albania|Algeria|Andorra|Armenia|Austria|Belgium|Bosnia and Herzegovina|Bulgaria|Croatia|Cyprus|Egypt|France|Germany|Greece|Hungary|Iraq|Israel|Italy|Jordan|Kosovo|Lebanon|Libya|Luxembourg|Malta|Monaco|Montenegro|Morocco|Netherlands|North Macedonia|Palestine|Portugal|Romania|San Marino|Serbia|Slovenia|Spain|Switzerland|Syria|Tunisia|Turkey|United Kingdom|Vatican City');
  GROUP_PROMPTS.push(['g-e-roman', 'Name a country with territory once in the *Roman Empire* (at its height, c. AD 117)', "wasn't part of the Roman Empire", 'roman']);
  G.ottoman = L('Albania|Algeria|Armenia|Azerbaijan|Bosnia and Herzegovina|Bulgaria|Croatia|Cyprus|Egypt|Eritrea|Georgia|Greece|Hungary|Iraq|Israel|Jordan|Kosovo|Kuwait|Lebanon|Libya|Moldova|Montenegro|North Macedonia|Palestine|Qatar|Romania|Saudi Arabia|Serbia|Sudan|Syria|Tunisia|Turkey|Ukraine|Yemen');
  GROUP_PROMPTS.push(['g-e-ottoman', 'Name a country with territory once in the *Ottoman Empire*', "wasn't part of the Ottoman Empire", 'ottoman']);
  G.mongol = L('Afghanistan|Armenia|Azerbaijan|China|Georgia|Iran|Iraq|Kazakhstan|Kyrgyzstan|Moldova|Mongolia|North Korea|Pakistan|Russia|South Korea|Syria|Tajikistan|Turkey|Turkmenistan|Ukraine|Uzbekistan');
  GROUP_PROMPTS.push(['g-e-mongol', 'Name a country with territory once ruled by the *Mongol Empire*', "wasn't ruled by the Mongol Empire", 'mongol']);
  G.persianempire = L('Afghanistan|Armenia|Azerbaijan|Bahrain|Bulgaria|Cyprus|Egypt|Georgia|Greece|Iran|Iraq|Israel|Jordan|Kuwait|Kyrgyzstan|Lebanon|Libya|North Macedonia|Oman|Pakistan|Palestine|Sudan|Syria|Tajikistan|Turkey|Turkmenistan|United Arab Emirates|Uzbekistan');
  GROUP_PROMPTS.push(['g-e-persian', 'Name a country with territory once in the *Persian (Achaemenid) Empire*', "wasn't part of the Persian Empire", 'persianempire']);
  G.british = L('Antigua and Barbuda|Australia|The Bahamas|Bahrain|Bangladesh|Barbados|Belize|Botswana|Brunei|Cameroon|Canada|Cook Islands|Cyprus|Dominica|Egypt|Eswatini|Fiji|The Gambia|Ghana|Grenada|Guyana|India|Iraq|Ireland|Israel|Jamaica|Jordan|Kenya|Kiribati|Kuwait|Lesotho|Malawi|Malaysia|Maldives|Malta|Mauritius|Myanmar|Namibia|Nauru|New Zealand|Nigeria|Niue|Pakistan|Palestine|Papua New Guinea|Qatar|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Seychelles|Sierra Leone|Singapore|Solomon Islands|Somalia|Somaliland|South Africa|South Sudan|Sri Lanka|Sudan|Tanzania|Tonga|Trinidad and Tobago|Tuvalu|Uganda|United Arab Emirates|United States|Vanuatu|Yemen|Zambia|Zimbabwe');
  GROUP_PROMPTS.push(['g-e-british', 'Name a country that was once a *British colony, protectorate or mandate*', "wasn't part of the British Empire", 'british']);
  G.french = L('Algeria|Benin|Burkina Faso|Cambodia|Cameroon|Canada|Central African Republic|Chad|Comoros|Republic of the Congo|Ivory Coast|Djibouti|Gabon|Guinea|Haiti|Laos|Lebanon|Madagascar|Mali|Mauritania|Mauritius|Morocco|Niger|Senegal|Seychelles|Syria|Togo|Tunisia|Vanuatu|Vietnam');
  GROUP_PROMPTS.push(['g-e-french', 'Name a country that was once a *French colony, protectorate or mandate*', "wasn't part of the French colonial empire", 'french']);
  G.spanish = L('Argentina|Belgium|Bolivia|Chile|Colombia|Costa Rica|Cuba|Dominican Republic|Ecuador|El Salvador|Equatorial Guinea|Guatemala|Honduras|Jamaica|Luxembourg|Mexico|Federated States of Micronesia|Morocco|Netherlands|Nicaragua|Palau|Panama|Paraguay|Peru|Philippines|Portugal|Trinidad and Tobago|United States|Uruguay|Venezuela');
  GROUP_PROMPTS.push(['g-e-spanish', 'Name a country with territory once in the *Spanish Empire*', "wasn't part of the Spanish Empire", 'spanish']);
  G.portuguese = L('Angola|Bahrain|Brazil|Cape Verde|Guinea-Bissau|India|Indonesia|Kenya|Malaysia|Morocco|Mozambique|Oman|São Tomé and Príncipe|Sri Lanka|Timor-Leste|Uruguay');
  GROUP_PROMPTS.push(['g-e-portuguese', 'Name a country with territory once in the *Portuguese Empire*', "wasn't part of the Portuguese Empire", 'portuguese']);
  G.russianempire = L('Armenia|Azerbaijan|Belarus|Estonia|Finland|Georgia|Kazakhstan|Kyrgyzstan|Latvia|Lithuania|Moldova|Poland|Russia|Tajikistan|Turkmenistan|Ukraine|United States|Uzbekistan');
  GROUP_PROMPTS.push(['g-e-russian', 'Name a country with territory once in the *Russian Empire* (Alaska included)', "wasn't part of the Russian Empire", 'russianempire']);
  G.habsburg = L('Austria|Bosnia and Herzegovina|Croatia|Czech Republic|Hungary|Italy|Poland|Romania|Serbia|Slovakia|Slovenia|Ukraine');
  GROUP_PROMPTS.push(['g-e-habsburg', 'Name a country with territory once in *Austria-Hungary*', "wasn't part of Austria-Hungary", 'habsburg']);
  G.germancol = L('Burundi|Cameroon|China|Marshall Islands|Federated States of Micronesia|Namibia|Nauru|Palau|Papua New Guinea|Rwanda|Samoa|Solomon Islands|Tanzania|Togo');
  GROUP_PROMPTS.push(['g-e-germancol', 'Name a country with territory once in the *German colonial empire*', "wasn't a German colony", 'germancol']);
  G.un45 = L('Argentina|Australia|Belarus|Belgium|Bolivia|Brazil|Canada|Chile|China|Colombia|Costa Rica|Cuba|Denmark|Dominican Republic|Ecuador|Egypt|El Salvador|Ethiopia|France|Greece|Guatemala|Haiti|Honduras|India|Iran|Iraq|Lebanon|Liberia|Luxembourg|Mexico|Netherlands|New Zealand|Nicaragua|Norway|Panama|Paraguay|Peru|Philippines|Poland|Russia|Saudi Arabia|South Africa|Syria|Turkey|Ukraine|United Kingdom|United States|Uruguay|Venezuela');
  GROUP_PROMPTS.push(['g-e-un45', 'Name an *original member of the UN* (1945)', "wasn't an original UN member", 'un45']);
  G.indep90 = L('Armenia|Azerbaijan|Belarus|Bosnia and Herzegovina|Croatia|Czech Republic|Eritrea|Estonia|Georgia|Kazakhstan|Kosovo|Kyrgyzstan|Latvia|Lithuania|Marshall Islands|Federated States of Micronesia|Moldova|Montenegro|Namibia|North Macedonia|Palau|Serbia|Slovakia|Slovenia|South Sudan|Tajikistan|Timor-Leste|Turkmenistan|Ukraine|Uzbekistan');
  GROUP_PROMPTS.push(['g-e-indep90', 'Name a country that *became independent in 1990 or later*', "became independent before 1990", 'indep90']);
  // Forbes billionaire list (March 2026), via Wikipedia "List of countries by number of billionaires"
  G.billionaire = L('United States|China|India|Germany|Russia|Italy|Canada|Brazil|Taiwan|United Kingdom|Singapore|France|Sweden|South Korea|Australia|Switzerland|Israel|Japan|Spain|Indonesia|Turkey|Thailand|Mexico|Malaysia|Norway|Greece|Philippines|Saudi Arabia|Netherlands|Czech Republic|Ireland|Belgium|Cyprus|Poland|Austria|Denmark|Finland|South Africa|Ukraine|Chile|Kazakhstan|Lebanon|Romania|United Arab Emirates|Vietnam|Egypt|Argentina|New Zealand|Hungary|Colombia|Nigeria|Morocco|Monaco|Bulgaria|Qatar|Oman|Slovakia|Georgia|Estonia|Nepal|Portugal|Barbados|Venezuela|Algeria|Eswatini|Iceland|Liechtenstein|Tanzania|Zimbabwe|Armenia|Belize|Croatia|Luxembourg|Albania');
  GROUP_PROMPTS.push(['g-e-billionaire', 'Name a country that is home to *at least one billionaire* (Forbes 2026)', "has no billionaire (Forbes 2026)", 'billionaire']);
  G.billionaire10 = L('United States|China|India|Germany|Russia|Italy|Canada|Brazil|Taiwan|United Kingdom|Singapore|France|Sweden|South Korea|Australia|Switzerland|Israel|Japan|Spain|Indonesia|Turkey|Thailand|Mexico|Malaysia|Norway|Greece|Philippines|Saudi Arabia|Netherlands|Czech Republic|Ireland|Belgium|Cyprus|Poland');
  GROUP_PROMPTS.push(['g-e-billionaire10', 'Name a country with *10 or more billionaires* (Forbes 2026)', "has fewer than 10 billionaires", 'billionaire10']);


  function buildPromptDefs() {
    var d = [], letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
    function add(id, text, neg, test) { d.push({ id: id, text: text, neg: neg, test: test }); }
    letters.forEach(function (ch) {
      var U = ch.toUpperCase();
      add('end-' + ch, 'Name a country that ends with the letter *' + U + '*', "doesn't end with " + U, function (s) { return s.L[s.L.length - 1] === ch; });
      add('has-' + ch, 'Name a country that contains the letter *' + U + '*', "has no " + U, function (s) { return s.L.indexOf(ch) >= 0; });
      add('not-' + ch, 'Name a country that does *not* contain the letter *' + U + '*', "contains the letter " + U, function (s) { return s.L.indexOf(ch) < 0; });
    });
    add('v-end', 'Name a country that ends in a *vowel*', "doesn't end in a vowel", function (s) { return VOWELS.indexOf(s.L[s.L.length - 1]) >= 0; });
    add('c-end', 'Name a country that ends in a *consonant*', "doesn't end in a consonant", function (s) { return VOWELS.indexOf(s.L[s.L.length - 1]) < 0; });
    add('v-start', 'Name a country that starts with a *vowel*', "doesn't start with a vowel", function (s) { return VOWELS.indexOf(s.L[0]) >= 0; });
    add('same-ends', 'Name a country that starts and ends with the *same letter*', "doesn't start and end with the same letter", function (s) { return s.L[0] === s.L[s.L.length - 1]; });
    add('v-both', 'Name a country that starts *and* ends with a vowel', "doesn't start and end with a vowel", function (s) { return VOWELS.indexOf(s.L[0]) >= 0 && VOWELS.indexOf(s.L[s.L.length - 1]) >= 0; });
    add('double', 'Name a country with a *double letter* in a word (like the "ee" in Greece)', "has no double letter", function (s) { return s.words.some(function (w) { return /(.)\1/.test(w); }); });
    add('one-word', 'Name a country whose name is a *single word*', "isn't a single word", function (s) { return s.nameWords.length === 1; });
    add('two-words', 'Name a country whose name has *exactly two words*', "doesn't have exactly two words", function (s) { return s.nameWords.length === 2; });
    add('3-words', 'Name a country whose name has *three or more words*', "doesn't have three or more words", function (s) { return s.nameWords.length >= 3; });
    for (var n = 3; n <= 9; n++) {
      (function (n) {
        add('min-' + n, 'Name a country with *at least ' + n + ' letters* in its name', "has fewer than " + n + " letters", function (s) { return s.L.length >= n; });
        add('max-' + n, 'Name a country with *' + n + ' letters or fewer* in its name', "has more than " + n + " letters", function (s) { return s.L.length <= n; });
      })(n);
    }
    [['land', 'contains "land"', 'has'], ['guinea', 'contains the word "Guinea"', 'has']].forEach(function (p) {
      add('has-' + p[0], 'Name a country whose name *' + p[1] + '*', "doesn't contain \"" + p[0] + "\"", function (s) { return s.L.indexOf(p[0]) >= 0; });
    });
    add('end-stan', 'Name a country whose name ends in *"stan"*', 'doesn\'t end in "stan"', function (s) { return /stan$/.test(s.L); });
    add('end-land', 'Name a country whose name ends in *"land"*', 'doesn\'t end in "land"', function (s) { return /land$/.test(s.L); });
    'abcdefghijklmnopqrstuvwxyz'.split('').forEach(function (a) {
      'abcdefghijklmnopqrstuvwxyz'.split('').forEach(function (b) {
        var suf = a + b;
        add('end2-' + suf, 'Name a country whose name ends in *"-' + suf + '"*', 'doesn\'t end in "-' + suf + '"', function (s) { return s.L.length > 2 && s.L.slice(-2) === suf; });
      });
    });
    GROUP_PROMPTS.forEach(function (g) {
      var names = G[g[3]];
      var set = {}; names.forEach(function (n) { set[n] = 1; });
      add(g[0], g[1], g[2], function (s) { return !!set[s.name]; });
      d[d.length - 1].group = true;
    });
    return d;
  }
  function buildPrompts(states) {
    var playable = states.filter(function (s) { return s.playable; });
    return buildPromptDefs().map(function (def) {
      def.valid = playable.filter(def.test);
      def.N = def.valid.length;
      return def;
    }).filter(function (p) { return p.N >= 10 && p.N <= 90; });
  }

  /* ---------- scoring: log-scaled rarity within the prompt's valid answers ---------- */
  function scoreFor(state, valid) {
    var vmax = -Infinity, vmin = Infinity;
    valid.forEach(function (s) { if (s.views > vmax) vmax = s.views; if (s.views < vmin) vmin = s.views; });
    var moreCommon = valid.filter(function (s) { return s.views > state.views; }).length;   // answers viewed more than yours
    var rank = valid.filter(function (s) { return s.views < state.views; }).length + 1;      // 1 = most obscure
    var score = vmax === vmin ? 100 : 100 * Math.log(vmax / state.views) / Math.log(vmax / vmin);   // log-scaled between the valid answers
    score = Math.max(0, Math.min(100, score));
    return { score: score, vmax: vmax, vmin: vmin, rank: rank, N: valid.length, moreCommon: moreCommon };
  }

  /* ---------- colours ---------- */
  var RAMP = [[0, [150, 156, 166]], [30, [72, 176, 108]], [60, [58, 128, 222]], [75, [142, 88, 206]], [90, [242, 188, 52]], [100, [226, 58, 62]]];   // gray, green, blue, purple, gold, red
  function scoreColor(score) {
    var a = RAMP[0], b = RAMP[1];
    for (var i = 0; i < RAMP.length - 1; i++) { if (score >= RAMP[i][0]) { a = RAMP[i]; b = RAMP[i + 1]; } }
    var t = Math.max(0, Math.min(1, (score - a[0]) / (b[0] - a[0])));
    var c = a[1].map(function (v, k) { return Math.round(v + (b[1][k] - v) * t); });
    return 'rgb(' + c.join(',') + ')';
  }

  /* ---------- combos ---------- */
  // Unique cycle: uniq = { set: [countries said this cycle], stack: n }. A repeat ends the cycle and starts a new one (that answer is its first).
  function uniqStep(uniq, name) {
    var set = uniq && uniq.set ? uniq.set.slice() : [], stack = uniq && uniq.stack ? uniq.stack : 0;
    if (!set.length) return { set: [name], stack: 0 };
    if (set.indexOf(name) >= 0) return { set: [name], stack: 0, reset: true };
    set.push(name); return { set: set, stack: stack + 1 };
  }
  var ISLAND = L('Antigua and Barbuda|Australia|The Bahamas|Bahrain|Bangladesh|Barbados|Belize|Brazil|Brunei|Cambodia|Canada|Cape Verde|Chile|China|Colombia|Comoros|Cook Islands|Costa Rica|Croatia|Cuba|Cyprus|Denmark|Dominica|Dominican Republic|Ecuador|Egypt|Equatorial Guinea|Estonia|Fiji|Finland|France|Germany|Greece|Grenada|Guinea-Bissau|Haiti|Honduras|Iceland|India|Indonesia|Iran|Ireland|Italy|Jamaica|Japan|Kenya|Kiribati|Kuwait|Madagascar|Malaysia|Maldives|Malta|Marshall Islands|Mauritius|Mexico|Federated States of Micronesia|Mozambique|Myanmar|Nauru|Netherlands|New Zealand|Nicaragua|Niue|North Korea|Northern Cyprus|Norway|Oman|Palau|Panama|Papua New Guinea|Philippines|Portugal|Qatar|Russia|Saint Kitts and Nevis|Saint Lucia|Saint Vincent and the Grenadines|Samoa|São Tomé and Príncipe|Saudi Arabia|Senegal|Seychelles|Sierra Leone|Singapore|Solomon Islands|South Korea|Spain|Sri Lanka|Sweden|Taiwan|Tanzania|Thailand|Timor-Leste|Tonga|Trinidad and Tobago|Tunisia|Turkey|Tuvalu|United Arab Emirates|United Kingdom|United States|Vanuatu|Venezuela|Vietnam|Yemen|Argentina');

  /* ---- extra combo data ---- */
  // population (millions, ~2025) of every country over 100 million
  var POP100 = { 'India': 1450, 'China': 1419, 'United States': 345, 'Indonesia': 283, 'Pakistan': 251, 'Nigeria': 232, 'Brazil': 212, 'Bangladesh': 174, 'Russia': 144, 'Ethiopia': 132, 'Mexico': 130, 'Japan': 124, 'Egypt': 116, 'Philippines': 115, 'Democratic Republic of the Congo': 109, 'Vietnam': 101 };
  // number of official towns / cities / municipalities (rough, my own compilation)
  var CITY1000 = L('India|China|United States|Brazil|Mexico|Russia|Germany|France|Italy|Spain|United Kingdom|Japan|Turkey|Philippines|Iran|Thailand|Argentina|Colombia|Peru|Canada|Switzerland|Austria|Czech Republic|Hungary|Romania|Slovakia|Ukraine|Poland|Algeria|Morocco|Madagascar|Lebanon|Azerbaijan');
  var CITY100 = L('Indonesia|Pakistan|Nigeria|Bangladesh|Egypt|Ethiopia|Tanzania|South Africa|Tunisia|Saudi Arabia|Vietnam|Myanmar|South Korea|North Korea|Malaysia|Cambodia|Nepal|Sri Lanka|Afghanistan|Iraq|Belarus|Uzbekistan|Bulgaria|Serbia|Croatia|Bosnia and Herzegovina|Slovenia|Sweden|Norway|Finland|Netherlands|Belgium|Greece|Portugal|Ireland|Chile|Ecuador|Venezuela|Bolivia|Paraguay|Uruguay|Guatemala|Honduras|El Salvador|Nicaragua|Dominican Republic|Haiti|Cuba|Australia|Mali|Senegal|Burkina Faso|Niger|Guinea|Ivory Coast|Ghana|Cameroon|Uganda|Zambia|Mozambique|Angola|Burundi|Israel|Jordan|Syria|Taiwan|Mongolia|Laos|Moldova|Armenia|Kyrgyzstan|Luxembourg|Cyprus|Kazakhstan|Democratic Republic of the Congo|Sudan|Yemen');
  var COMBO_INFO = {
    unique: 'each new country in your current cycle adds a stack (+0.05× each); repeating a country resets it',
    triple: 'three answers in a row over 50 raw points',
    comeback: 'over 75 right after an answer under 15',
    perfect: 'the rarest possible answer twice in a row',
    genius: 'fewer than 1 million Wikipedia views',
    knower: 'fewer than 2 million Wikipedia views',
    island: 'a country with island territory',
    city100: 'at least 100 official towns or cities',
    city1000: 'at least 1,000 official towns or cities',
    longname: 'a name with 8+ letters: +0.02x per letter from 1.02x at 8',
    soup: '5+ different letters in the name: +0.03x per letter from 1.03x at 5',
    vowels: '2+ vowels in the name: +0.02x per vowel from 1.02x at 2',
    popular: 'population over 100 million: +0.01x per extra 100 million from 1.05x (max 1.15x)'
  };
  // ctx: { hist, uniqStack, name, score, rank, views }
  function combosFor(ctx) {
    if (ctx.set === 'el') return combosForEl(ctx);
    var hist = ctx.hist || [], prev = hist.length ? hist[hist.length - 1] : null, prev2 = hist.length > 1 ? hist[hist.length - 2] : null, out = [];
    function add(id, label, mult) { out.push({ id: id, label: label, mult: Math.round(mult * 100) / 100, tip: COMBO_INFO[id] }); }
    if (ctx.uniqStack > 0) add('unique', 'Unique ×' + ctx.uniqStack, 1 + 0.05 * ctx.uniqStack);
    if (prev && prev2 && prev.score > 50 && prev2.score > 50 && ctx.score > 50) add('triple', 'Triple-Trouble', 1.5);
    if (prev && prev.score < 15 && ctx.score > 75) add('comeback', 'Comeback', 1.2);
    if (prev && prev.top && ctx.rank === 1) add('perfect', 'Double-Perfect', 2);
    if (ctx.views < 1e6) add('genius', 'Niche-Genius', 1.3); else if (ctx.views < 2e6) add('knower', 'Niche-Knower', 1.2);
    if (ISLAND.indexOf(ctx.name) >= 0) add('island', 'Island in the Rough', 1.02);
    if (CITY1000.indexOf(ctx.name) >= 0) add('city1000', 'City Supremacy', 1.1); else if (CITY100.indexOf(ctx.name) >= 0) add('city100', 'City Super', 1.05);
    var nl = fold(ctx.name).replace(/[^a-z]/g, ''), uniq = {}, vw = 0, i;
    for (i = 0; i < nl.length; i++) { uniq[nl[i]] = 1; if ('aeiou'.indexOf(nl[i]) >= 0) vw++; }
    var nu = Object.keys(uniq).length;
    if (nl.length >= 8) add('longname', 'Long Name', 1.02 + 0.02 * (nl.length - 8));
    if (nu >= 5) add('soup', 'Alphabet soup', 1.03 + 0.03 * (nu - 5));
    if (vw >= 2) add('vowels', 'Vowel Stacker', 1.02 + 0.02 * (vw - 2));
    if (POP100[ctx.name]) add('popular', 'Popularity', Math.min(1.15, 1.05 + 0.01 * (Math.floor(POP100[ctx.name] / 100) - 1)));
    return out;
  }


  /* ======================= ELEMENTS (periodic-table set) ======================= */
  var EL_ALIASES = [['Aluminum', ['aluminium']], ['Cesium', ['caesium']], ['Sulfur', ['sulphur']], ['Mercury', ['quicksilver', 'hydrargyrum']],
    ['Tungsten', ['wolfram']], ['Sodium', ['natrium']], ['Potassium', ['kalium']], ['Iron', ['ferrum']], ['Copper', ['cuprum']], ['Silver', ['argentum']],
    ['Gold', ['aurum']], ['Lead', ['plumbum']], ['Tin', ['stannum']], ['Antimony', ['stibium']]];
  function buildIndexEl(states) {
    var keys = new Map(), byName = new Map();
    states.forEach(function (s) { byName.set(s.name, s); });
    function add(k, s) { k = fold(k); if (k && !keys.has(k)) keys.set(k, s); }
    states.forEach(function (s) { add(s.name, s); });
    states.forEach(function (s) { add(s.sym, s); });                        // symbols: "Fe", "au" ... (names win a clash)
    EL_ALIASES.forEach(function (a) { var s = byName.get(a[0]); if (s) a[1].forEach(function (v) { add(v, s); }); });
    return { keys: keys, byName: byName, el: true };
  }
  function per(s) { var z = s.z; return z <= 2 ? 1 : z <= 10 ? 2 : z <= 18 ? 3 : z <= 36 ? 4 : z <= 54 ? 5 : z <= 86 ? 6 : 7; }
  var PERIODS = [0, 1, 2, 3, 4, 5, 6, 7];
  function buildPromptDefsEl() {
    var d = [], letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
    function add(id, text, neg, test, group) { var o = { id: id, text: text, neg: neg, test: test }; if (group) o.group = true; d.push(o); }
    function has(v) { return v !== null && v !== undefined; }
    letters.forEach(function (ch) {
      var U = ch.toUpperCase();
      add('start-' + ch, 'Name an element whose name starts with the letter *' + U + '*', "doesn't start with " + U, function (s) { return s.L[0] === ch; });
      add('end-' + ch, 'Name an element whose name ends with the letter *' + U + '*', "doesn't end with " + U, function (s) { return s.L[s.L.length - 1] === ch; });
      add('has-' + ch, 'Name an element whose name contains the letter *' + U + '*', "has no " + U, function (s) { return s.L.indexOf(ch) >= 0; });
      add('not-' + ch, 'Name an element whose name does *not* contain the letter *' + U + '*', "contains the letter " + U, function (s) { return s.L.indexOf(ch) < 0; });
      add('sym-' + ch, 'Name an element whose *symbol* starts with *' + U + '*', "has a symbol that doesn't start with " + U, function (s) { return s.sym[0].toLowerCase() === ch; });
    });
    [['ium', 'ium'], ['um', 'um'], ['on', 'on'], ['ine', 'ine'], ['gen', 'gen']].forEach(function (p) {
      add('suf-' + p[0], 'Name an element whose name ends in *“-' + p[1] + '”*', 'doesn\'t end in “-' + p[1] + '”', function (s) { return s.L.slice(-p[0].length) === p[0]; });
    });
    add('v-end', 'Name an element whose name ends in a *vowel*', "doesn't end in a vowel", function (s) { return VOWELS.indexOf(s.L[s.L.length - 1]) >= 0; });
    add('c-end', 'Name an element whose name ends in a *consonant*', "doesn't end in a consonant", function (s) { return VOWELS.indexOf(s.L[s.L.length - 1]) < 0; });
    add('v-start', 'Name an element whose name starts with a *vowel*', "doesn't start with a vowel", function (s) { return VOWELS.indexOf(s.L[0]) >= 0; });
    add('c-start', 'Name an element whose name starts with a *consonant*', "doesn't start with a consonant", function (s) { return VOWELS.indexOf(s.L[0]) < 0; });
    add('double', 'Name an element with a *double letter* in its name (like the “ll” in Tellurium)', "has no double letter", function (s) { return /(.)\1/.test(s.L); });
    for (var n = 4; n <= 12; n++) {
      (function (n) {
        add('min-' + n, 'Name an element with *at least ' + n + ' letters* in its name', "has fewer than " + n + " letters", function (s) { return s.L.length >= n; });
        add('max-' + n, 'Name an element with *' + n + ' letters or fewer* in its name', "has more than " + n + " letters", function (s) { return s.L.length <= n; });
      })(n);
    }
    // melting / boiling points (known values only), shown in °C
    [0, 500, 1000, 1500, 2000].forEach(function (t) {
      add('mp-gt-' + t, 'Name an element that melts *above ' + t + ' °C*', "doesn't melt above " + t + " °C (or has no known melting point)", function (s) { return has(s.mp) && s.mp > t; });
    });
    [-200, -100, 0, 100, 300, 700, 1000, 1500].forEach(function (t) {
      add('mp-lt-' + t, 'Name an element that melts *below ' + t + ' °C*', "doesn't melt below " + t + " °C (or has no known melting point)", function (s) { return has(s.mp) && s.mp < t; });
    });
    [1000, 2000, 3000, 4000].forEach(function (t) {
      add('bp-gt-' + t, 'Name an element that boils *above ' + t + ' °C*', "doesn't boil above " + t + " °C (or has no known boiling point)", function (s) { return has(s.bp) && s.bp > t; });
    });
    [-100, 0, 500, 1000].forEach(function (t) {
      add('bp-lt-' + t, 'Name an element that boils *below ' + t + ' °C*', "doesn't boil below " + t + " °C (or has no known boiling point)", function (s) { return has(s.bp) && s.bp < t; });
    });
    [5, 8, 10, 15, 20].forEach(function (t) {
      add('d-gt-' + t, 'Name an element *denser than ' + t + ' g/cm³*', "isn't denser than " + t + " g/cm³ (or has no measured density)", function (s) { return has(s.dens) && s.dens > t; });
    });
    [1, 2, 3].forEach(function (t) {
      add('d-lt-' + t, 'Name an element *less dense than ' + t + ' g/cm³*', "isn't less dense than " + t + " g/cm³", function (s) { return has(s.dens) && s.dens < t; });
    });
    // state, family, period
    var G2 = [
      ['gas', 'Name an element that is a *gas* at room temperature', "isn't a gas at room temperature", function (s) { return s.gas; }],
      ['solid', 'Name an element that is a *solid* at room temperature', "isn't a solid at room temperature (or is unconfirmed)", function (s) { return s.solid; }],
      ['lan', 'Name a *lanthanide*', "isn't a lanthanide", function (s) { return s.lan; }],
      ['act', 'Name an *actinide*', "isn't an actinide", function (s) { return s.act; }],
      ['fblock', 'Name a *lanthanide or actinide* (the two rows under the table)', "isn't a lanthanide or actinide", function (s) { return s.lan || s.act; }],
      ['tm', 'Name a *transition metal* (groups 3–12)', "isn't a transition metal", function (s) { return s.tm; }],
      ['ae', 'Name an *alkali or alkaline-earth metal* (groups 1–2, not hydrogen)', "isn't in group 1 or 2", function (s) { return s.ae; }],
      ['nonmetal', 'Name a *nonmetal* (including the noble gases)', "isn't a nonmetal", function (s) { return s.nonmetal; }],
      ['pd2', 'Name an element in *period 2* (the second row of the table)', "isn't in period 2", function (s) { return per(s) === 2; }],
      ['pd3', 'Name an element in *period 3*', "isn't in period 3", function (s) { return per(s) === 3; }],
      ['pd4', 'Name an element in *period 4*', "isn't in period 4", function (s) { return per(s) === 4; }],
      ['pd5', 'Name an element in *period 5*', "isn't in period 5", function (s) { return per(s) === 5; }],
      ['pd6', 'Name an element in *period 6*', "isn't in period 6", function (s) { return per(s) === 6; }],
      ['pd7', 'Name an element in *period 7*', "isn't in period 7", function (s) { return per(s) === 7; }],
      ['pd-123', 'Name an element in *period 1, 2 or 3* (the top three rows)', "isn't in the top three periods", function (s) { return per(s) <= 3; }],
      ['pd-45', 'Name an element in *period 4 or 5*', "isn't in period 4 or 5", function (s) { return per(s) === 4 || per(s) === 5; }],
      ['pd-67', 'Name an element in *period 6 or 7* (the bottom two periods)', "isn't in period 6 or 7", function (s) { return per(s) >= 6; }],
      ['pd-even', 'Name an element in an *even-numbered period* (2, 4 or 6)', "is in an odd-numbered period", function (s) { return per(s) % 2 === 0; }],
      ['pd-odd', 'Name an element in an *odd-numbered period* (1, 3, 5 or 7)', "is in an even-numbered period", function (s) { return per(s) % 2 === 1; }],
      ['pd-3up', 'Name an element in *period 3 or lower down the table* (period 3–7)', "is in period 1 or 2", function (s) { return per(s) >= 3; }],
      ['pd-with-carbon', 'Name an element in the *same period as Carbon*', "isn't in the same period as Carbon", function (s) { return per(s) === PERIODS[2] && s.name !== 'Carbon'; }],
      ['pd-with-sodium', 'Name an element in the *same period as Sodium*', "isn't in the same period as Sodium", function (s) { return per(s) === PERIODS[3] && s.name !== 'Sodium'; }],
      ['pd-with-iron', 'Name an element in the *same period as Iron*', "isn't in the same period as Iron", function (s) { return per(s) === PERIODS[4] && s.name !== 'Iron'; }],
      ['pd-with-silver', 'Name an element in the *same period as Silver*', "isn't in the same period as Silver", function (s) { return per(s) === PERIODS[5] && s.name !== 'Silver'; }],
      ['pd-with-gold', 'Name an element in the *same period as Gold*', "isn't in the same period as Gold", function (s) { return per(s) === PERIODS[6] && s.name !== 'Gold'; }],
      ['pd-with-uranium', 'Name an element in the *same period as Uranium*', "isn't in the same period as Uranium", function (s) { return per(s) === PERIODS[7] && s.name !== 'Uranium'; }],
      ['rad', 'Name an element with *no stable isotopes*', "has at least one stable isotope", function (s) { return s.rad; }],
      ['anc', 'Name an element *known since antiquity*', "wasn't known since antiquity", function (s) { return s.anc; }],
      ['y-pre1800', 'Name an element *discovered before 1800* (or known since antiquity)', "wasn't discovered before 1800", function (s) { return s.year !== null && s.year < 1800; }],
      ['y-1800s', 'Name an element *discovered in the 1800s*', "wasn't discovered in the 1800s", function (s) { return s.year >= 1800 && s.year < 1900; }],
      ['y-1900s', 'Name an element *discovered in the 1900s or later*', "was discovered before 1900", function (s) { return s.year >= 1900; }],
      ['y-1950', 'Name an element *discovered in 1950 or later*', "was discovered before 1950", function (s) { return s.year >= 1950; }],
      ['person', 'Name an element *named after a person*', "isn't named after a person", function (s) { return s.person; }],
      ['place', 'Name an element *named after a place* (a country, city, region or village)', "isn't named after a place", function (s) { return s.place; }],
      ['symdiff', 'Name an element whose *symbol doesn’t match its English name* (like Au for gold)', "has a symbol that matches its English name", function (s) { return s.symdiff; }],
      ['single', 'Name an element with a *one-letter symbol*', "has a two-letter symbol", function (s) { return s.single; }]
    ];
    G2.forEach(function (g) { add(g[0], g[1], g[2], g[3], true); });
    return d;
  }
  function buildPromptsEl(states) {
    var out = [];
    buildPromptDefsEl().forEach(function (def) {
      def.valid = states.filter(def.test); def.N = def.valid.length;
      if (def.N >= 8 && def.N <= 105) out.push(def);
    });
    return out;
  }
  var COMBO_INFO_EL = {
    unique: 'each new element in your current cycle adds a stack (+0.05× each); repeating an element resets it',
    triple: 'three answers in a row over 50 raw points',
    comeback: 'over 75 right after an answer under 15',
    perfect: 'the rarest possible answer twice in a row',
    genius: 'fewer than 1 million Wikipedia views',
    knower: 'fewer than 1.8 million Wikipedia views',
    longname: 'a name with 9+ letters: +0.02x per letter from 1.02x at 9',
    soup: '6+ different letters in the name: +0.03x per letter from 1.03x at 6',
    vowels: '4+ vowels in the name: +0.02x per vowel from 1.02x at 4'
  };
  function combosForEl(ctx) {
    var hist = ctx.hist || [], prev = hist.length ? hist[hist.length - 1] : null, prev2 = hist.length > 1 ? hist[hist.length - 2] : null, out = [];
    function add(id, label, mult) { out.push({ id: id, label: label, mult: Math.round(mult * 100) / 100, tip: COMBO_INFO_EL[id] }); }
    if (ctx.uniqStack > 0) add('unique', 'Unique ×' + ctx.uniqStack, 1 + 0.05 * ctx.uniqStack);
    if (prev && prev2 && prev.score > 50 && prev2.score > 50 && ctx.score > 50) add('triple', 'Triple-Trouble', 1.5);
    if (prev && prev.score < 15 && ctx.score > 75) add('comeback', 'Comeback', 1.2);
    if (prev && prev.top && ctx.rank === 1) add('perfect', 'Double-Perfect', 2);
    if (ctx.views < 1e6) add('genius', 'Niche-Genius', 1.3); else if (ctx.views < 1.8e6) add('knower', 'Niche-Knower', 1.2);
    var nl = fold(ctx.name).replace(/[^a-z]/g, ''), uniq = {}, vw = 0, i;
    for (i = 0; i < nl.length; i++) { uniq[nl[i]] = 1; if ('aeiou'.indexOf(nl[i]) >= 0) vw++; }
    var nu = Object.keys(uniq).length;
    if (nl.length >= 9) add('longname', 'Long Name', 1.02 + 0.02 * (nl.length - 9));
    if (nu >= 6) add('soup', 'Alphabet soup', 1.03 + 0.03 * (nu - 6));
    if (vw >= 4) add('vowels', 'Vowel Stacker', 1.02 + 0.02 * (vw - 4));
    return out;
  }

  /* ---------- projection (Natural Earth, same formula as the build script) ---------- */
  function project(lon, lat) {
    var l = lon * Math.PI / 180, p = lat * Math.PI / 180, p2 = p * p, p4 = p2 * p2;
    return [
      l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))),
      p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4)))
    ];
  }

  var api = { buildIndexEl: buildIndexEl, buildPromptsEl: buildPromptsEl, fold: fold, ALIASES: ALIASES, prepare: prepare, buildIndex: buildIndex, resolve: resolve, osa: osa,
              buildPrompts: buildPrompts, GROUPS: G, scoreFor: scoreFor, scoreColor: scoreColor, project: project, combosFor: combosFor, uniqStep: uniqStep, ISLAND: ISLAND, CITY1000: CITY1000, CITY100: CITY100, POP100: POP100 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Logic = api;
})(typeof self !== 'undefined' ? self : this);
