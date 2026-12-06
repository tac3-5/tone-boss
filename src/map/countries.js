// 地图辨析的题库：28 个国家，每条给一句中文、一句英文的「特色提示」。
// 提示里刻意不出现国名（中英文都不出现），否则一眼就答出来了。
// id 必须和 web/assets/world-map.svg 里的 data-name 一致（自然地球 110m 的英文名）。
import { CENTERS } from './centers.js';

export const MAP_COUNTRIES = [
  {
    id: 'Japan', zh: '日本', en: 'Japan',
    hintZh: '这里的人爱吃生鱼片和拉面，春天樱花铺满街道，新干线跑得比风还快。',
    hintEn: 'People here love sushi and ramen, cherry blossoms fill the streets in spring, and bullet trains run faster than the wind.',
  },
  {
    id: 'China', zh: '中国', en: 'China',
    hintZh: '这里的长城修了两千多年，过年要贴红对联、放鞭炮，米饭和面条都是主食。',
    hintEn: 'A wall here took more than two thousand years to build; families put up red couplets for the New Year and set off firecrackers.',
  },
  {
    id: 'South Korea', zh: '韩国', en: 'South Korea',
    hintZh: '这里的餐桌永远有一碟泡菜，冬天冷得刺骨，年轻人追偶像剧、跳街舞。',
    hintEn: 'Every table here comes with a dish of kimchi, winters are freezing cold, and K-pop is everywhere.',
  },
  {
    id: 'Thailand', zh: '泰国', en: 'Thailand',
    hintZh: '这里到处是金顶寺庙和夜市，人们见面双手合十，菜里爱放椰奶和香茅。',
    hintEn: 'Golden temples and night markets are everywhere here, people greet each other with palms together, and the food is full of coconut milk and lemongrass.',
  },
  {
    id: 'Vietnam', zh: '越南', en: 'Vietnam',
    hintZh: '这里的人爱喝滴漏咖啡，出门多骑摩托车，一碗热汤粉是国民早餐。',
    hintEn: 'People here drink drip coffee, get around on motorbikes, and a hot bowl of noodle soup is the national breakfast.',
  },
  {
    id: 'India', zh: '印度', en: 'India',
    hintZh: '这里的火车顶上都能坐人，咖喱香料味很重，圣河边每天有人沐浴。',
    hintEn: 'Trains here are so crowded that people ride on the roof, curry spices fill the air, and pilgrims bathe in a sacred river.',
  },
  {
    id: 'Russia', zh: '俄罗斯', en: 'Russia',
    hintZh: '这里冬天零下三十度，人们喝伏特加取暖，芭蕾和套娃都很有名。',
    hintEn: 'Winters here drop to minus thirty, people drink vodka to stay warm, and ballet and nesting dolls are famous.',
  },
  {
    id: 'Egypt', zh: '埃及', en: 'Egypt',
    hintZh: '一条大河穿过沙漠，河边立着几千年前的金字塔和狮身人面像。',
    hintEn: 'A great river cuts through the desert here, and pyramids and a sphinx have stood by its banks for thousands of years.',
  },
  {
    id: 'South Africa', zh: '南非', en: 'South Africa',
    hintZh: '这里最南端的好望角连接两大洋，钻石和黄金很多，海边还住着企鹅。',
    hintEn: 'The southern tip of this land meets two oceans, diamonds and gold are abundant, and penguins live on its beaches.',
  },
  {
    id: 'Kenya', zh: '肯尼亚', en: 'Kenya',
    hintZh: '这里的草原上动物大迁徙，狮子追着角马跑，人们爱穿红色披肩。',
    hintEn: 'On the plains here, wildebeest migrate in huge herds while lions follow, and people wear bright red shawls.',
  },
  {
    id: 'France', zh: '法国', en: 'France',
    hintZh: '这里的人爱吃面包和奶酪，铁塔每晚闪灯，葡萄酒庄园遍地。',
    hintEn: 'People here love bread and cheese, a famous iron tower sparkles every night, and vineyards cover the countryside.',
  },
  {
    id: 'United Kingdom', zh: '英国', en: 'United Kingdom',
    hintZh: '这里的人爱喝下午茶，下雨天常带伞，红色双层巴士满街跑。',
    hintEn: 'People here take afternoon tea, always carry an umbrella in the rain, and red double-decker buses fill the streets.',
  },
  {
    id: 'Germany', zh: '德国', en: 'Germany',
    hintZh: '这里的啤酒节每年秋天开，高速公路不限速，香肠和面包很有名。',
    hintEn: 'A beer festival opens here every autumn, the motorway has no speed limit, and sausages and bread are famous.',
  },
  {
    id: 'Italy', zh: '意大利', en: 'Italy',
    hintZh: '这里的人爱吃披萨和意面，斗兽场和斜塔都很老，出门必喝浓缩咖啡。',
    hintEn: 'People here love pizza and pasta, an ancient arena and a leaning tower still stand, and espresso is a daily ritual.',
  },
  {
    id: 'Spain', zh: '西班牙', en: 'Spain',
    hintZh: '这里的人下午两点才吃午饭，晚上十点才吃晚饭，斗牛和弗拉明戈很出名。',
    hintEn: 'People here eat lunch at two in the afternoon and dinner at ten, and bullfighting and flamenco are famous.',
  },
  {
    id: 'Greece', zh: '希腊', en: 'Greece',
    hintZh: '这里的白房子蓝屋顶建在海边，古老神话里的神住在山上，橄榄油特别香。',
    hintEn: 'White houses with blue roofs line the sea here, the gods of old myths lived on its mountains, and its olive oil is superb.',
  },
  {
    id: 'Netherlands', zh: '荷兰', en: 'Netherlands',
    hintZh: '这里的人爱骑自行车，风车和郁金香遍地，地势低得要靠堤坝挡海。',
    hintEn: 'People here ride bicycles everywhere, windmills and tulips fill the land, and dikes hold back the sea.',
  },
  {
    id: 'Norway', zh: '挪威', en: 'Norway',
    hintZh: '这里的峡湾又深又长，冬天能看到极光，三文鱼特别有名。',
    hintEn: 'Deep fjords cut into the coast here, the northern lights glow in winter, and salmon is a national treasure.',
  },
  {
    id: 'Brazil', zh: '巴西', en: 'Brazil',
    hintZh: '这里的狂欢节跳桑巴，足球是信仰，亚马逊雨林有一半在境内。',
    hintEn: 'Carnival here means samba dancing, football is a religion, and half of the Amazon rainforest lies within its borders.',
  },
  {
    id: 'Argentina', zh: '阿根廷', en: 'Argentina',
    hintZh: '这里的草原上牛仔放牛，探戈从街头跳到舞厅，牛排配红酒最地道。',
    hintEn: 'Cowboys ride across the grasslands here, tango travels from street to ballroom, and steak with red wine is the local way.',
  },
  {
    id: 'United States of America', zh: '美国', en: 'United States of America',
    hintZh: '这里的公路又长又直，好莱坞拍电影，汉堡和可乐到处都是。',
    hintEn: 'Long straight highways cross this land, Hollywood makes movies, and burgers and cola are everywhere.',
  },
  {
    id: 'Canada', zh: '加拿大', en: 'Canada',
    hintZh: '这里冬天到处结冰，枫糖浆浇在松饼上，麋鹿在林子里走。',
    hintEn: 'Everything freezes over in winter here, maple syrup is poured on pancakes, and moose wander the woods.',
  },
  {
    id: 'Mexico', zh: '墨西哥', en: 'Mexico',
    hintZh: '这里的玉米饼卷一切，辣椒很辣，亡灵节要摆万寿菊。',
    hintEn: 'Corn tortillas wrap everything here, chilies are seriously hot, and marigolds decorate the Day of the Dead.',
  },
  {
    id: 'Australia', zh: '澳大利亚', en: 'Australia',
    hintZh: '这里的袋鼠会跳着走，考拉抱树睡觉，大堡礁在海底。',
    hintEn: 'Kangaroos hop across this land, koalas sleep in the trees, and a huge reef lies under the sea.',
  },
  {
    id: 'New Zealand', zh: '新西兰', en: 'New Zealand',
    hintZh: '这里羊比人多，电影在这里拍中土世界，南岛有冰川和星空。',
    hintEn: 'There are more sheep than people here, movies were filmed in its middle-earth landscapes, and the south has glaciers and dark skies.',
  },
  {
    id: 'Turkey', zh: '土耳其', en: 'Turkey',
    hintZh: '这里横跨两个大洲，热气球在石林上空飞，烤肉卷饼很香。',
    hintEn: 'This land bridges two continents, hot-air balloons drift over stone valleys, and grilled meat wraps are delicious.',
  },
  {
    id: 'Saudi Arabia', zh: '沙特阿拉伯', en: 'Saudi Arabia',
    hintZh: '这里是沙漠之国，麦加每年有百万人朝圣，石油让它富得流油。',
    hintEn: 'This is a desert country, millions of pilgrims visit a holy city every year, and oil makes it rich.',
  },
  {
    id: 'Indonesia', zh: '印度尼西亚', en: 'Indonesia',
    hintZh: '这里有一万七千多个岛，火山很多，巴厘岛的海滩人人爱。',
    hintEn: 'This country has more than seventeen thousand islands, many volcanoes, and beaches that everyone loves.',
  },
];

/**
 * 每个候选国的「小档案」：国家代码 + 大洲。
 * 只放能一眼核对的事实（国家代码、大洲），不写首都/人口这类容易记错的数据。
 */
export const MAP_META = {
  Japan: { code: 'JP', continentZh: '东亚', continentEn: 'East Asia' },
  China: { code: 'CN', continentZh: '东亚', continentEn: 'East Asia' },
  'South Korea': { code: 'KR', continentZh: '东亚', continentEn: 'East Asia' },
  Thailand: { code: 'TH', continentZh: '东南亚', continentEn: 'Southeast Asia' },
  Vietnam: { code: 'VN', continentZh: '东南亚', continentEn: 'Southeast Asia' },
  Indonesia: { code: 'ID', continentZh: '东南亚', continentEn: 'Southeast Asia' },
  India: { code: 'IN', continentZh: '南亚', continentEn: 'South Asia' },
  Russia: { code: 'RU', continentZh: '欧亚大陆', continentEn: 'Europe & Asia' },
  Turkey: { code: 'TR', continentZh: '西亚与东南欧', continentEn: 'West Asia & Southeast Europe' },
  'Saudi Arabia': { code: 'SA', continentZh: '西亚', continentEn: 'West Asia' },
  Egypt: { code: 'EG', continentZh: '北非', continentEn: 'North Africa' },
  Kenya: { code: 'KE', continentZh: '东非', continentEn: 'East Africa' },
  'South Africa': { code: 'ZA', continentZh: '南部非洲', continentEn: 'Southern Africa' },
  France: { code: 'FR', continentZh: '西欧', continentEn: 'Western Europe' },
  'United Kingdom': { code: 'GB', continentZh: '西欧', continentEn: 'Western Europe' },
  Netherlands: { code: 'NL', continentZh: '西欧', continentEn: 'Western Europe' },
  Germany: { code: 'DE', continentZh: '中欧', continentEn: 'Central Europe' },
  Italy: { code: 'IT', continentZh: '南欧', continentEn: 'Southern Europe' },
  Spain: { code: 'ES', continentZh: '南欧', continentEn: 'Southern Europe' },
  Greece: { code: 'GR', continentZh: '南欧', continentEn: 'Southern Europe' },
  Norway: { code: 'NO', continentZh: '北欧', continentEn: 'Northern Europe' },
  'United States of America': { code: 'US', continentZh: '北美', continentEn: 'North America' },
  Canada: { code: 'CA', continentZh: '北美', continentEn: 'North America' },
  Mexico: { code: 'MX', continentZh: '北美', continentEn: 'North America' },
  Brazil: { code: 'BR', continentZh: '南美', continentEn: 'South America' },
  Argentina: { code: 'AR', continentZh: '南美', continentEn: 'South America' },
  Australia: { code: 'AU', continentZh: '大洋洲', continentEn: 'Oceania' },
  'New Zealand': { code: 'NZ', continentZh: '大洋洲', continentEn: 'Oceania' },
};

/** 小档案；非候选国返回 null */
export function countryMeta(id) {
  return MAP_META[id] ?? null;
}

/** 按 id 取国家；点到的非候选国返回 null */
export function findCountry(id) {
  return MAP_COUNTRIES.find((c) => c.id === id) ?? null;
}

/** 国家的质心 [lat, lon]；centers.js 里没有就返回 null */
export function countryCenter(id) {
  const c = CENTERS[id];
  return Array.isArray(c) ? c : null;
}

/** 两点球面距离（公里），入参都是 [lat, lon] */
export function distanceKm(a, b) {
  if (!a || !b) return null;
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** 把公里数写成人话：不到 1000 说公里，超过说「约 1.2 万公里」 */
export function formatKm(km) {
  if (km == null) return '';
  if (km < 1000) return km + ' 公里';
  const wan = km / 10000;
  return wan >= 1 ? '约 ' + wan.toFixed(1) + ' 万公里' : '约 ' + Math.round(km / 100) / 10 + ' 千公里';
}

/** 洗牌出一个不重复的题目队列 */
export function buildQuestionQueue(rng = Math.random) {
  const list = MAP_COUNTRIES.slice();
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}