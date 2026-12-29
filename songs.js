/**
 * Combined 1,500-song catalog (Vietnamese + US-UK + K-Pop BTS/BLACKPINK/BIGBANG).
 * Automatically deduplicates and assigns decade eras ('80s-90s', '2000s', '2010s', '2020s')
 * for instant decade-based playlists.
 */
(() => {
  const ERA_80S_90S_ARTISTS = /lam trường|đan trường|mỹ linh|hồng nhung|bằng kiều|phương thanh|khánh ly|chế linh|như quỳnh|quang lê|lệ quyên|đan nguyên|phi nhung|hương lan|duy khánh|giao linh|thanh tuyền|tuấn ngọc|quang dũng|trần thu hà|thu phương|cẩm ly|nguyễn hưng|y vân|ngô thụy miên|queen|michael jackson|backstreet boys|westlife|celine dion|whitney houston|mariah carey|george michael|wham|a-ha|rick astley|the police|guns n' roses|bon jovi|oasis|nirvana|eagles|ac\/dc|metallica|cranberries|radiohead/i;
  const ERA_2000S_ARTISTS = /bảo thy|khánh phương|quang vinh|đông nhi|khắc việt|the men|thùy chi|khởi my|tuấn hưng|mỹ tâm|hồ ngọc hà|đàm vĩnh hưng|phạm quỳnh anh|ngô kiến huy|duy mạnh|hồng ngọc|minh vương|bức tường|microwave|britney spears|linkin park|green day|evanescence|50 cent|usher|beyonce|rihanna|lady gaga|katy perry|coldplay|eminem|maroon 5|adele|bigbang|shane filan|fall out boy|the killers|the white stripes|jay-z|kanye west|daft punk/i;
  const ERA_2020S_ARTISTS = /hieuthuhai|wren evans|tlinh|low g|mck|obito|mono|tăng duy tân|quang hùng|grey d|amee|chillies|thịnh suy|w\/n|ronboogz|vsoul|changg|jsol|hoàng duyên|nal|datkaa|o\.lew|buitruonglinh|maydays|madihu|sabrina carpenter|olivia rodrigo|chappell roan|benson boone|teddy swims|tate mcrae|doja cat|billie eilish|sza|david kushner|noah kahan|dasha|shaboozey|rema|silk sonic|glass animals|lil nas x|the kid laroi/i;

  function detectEra(song) {
    const g = song.genre || '';
    const a = song.artist || '';
    if (/8x|bolero|trịnh|nhạc xưa|80s|classic|dân ca|trữ tình/i.test(g) || ERA_80S_90S_ARTISTS.test(a)) {
      return '80s_90s';
    }
    if (ERA_2020S_ARTISTS.test(a) || /lo-fi|afrobeats/i.test(g)) {
      return '2020s';
    }
    if (/nhạc 9x|punk|britpop/i.test(g) || ERA_2000S_ARTISTS.test(a)) {
      return '2000s';
    }
    return '2010s';
  }

  const raw = [
    ...(window.SONGS_VN || []),
    ...(window.SONGS_VN_2 || []),
    ...(window.SONGS_VN_3 || []),
    ...(window.SONGS_INTL || []),
    ...(window.SONGS_INTL_2 || []),
  ];

  const seen = new Set();
  const deduped = [];
  for (const song of raw) {
    const key = `${song.title.trim().toLowerCase()}|${song.artist.trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      ...song,
      era: song.era || detectEra(song),
    });
  }

  window.SONG_CATALOG = deduped;
})();
