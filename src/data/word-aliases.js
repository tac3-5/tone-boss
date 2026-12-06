/**
 * 定向模式的「多语言别名」小表。
 *
 * 词库本身只有英文释义（CC-CEDICT 派生），但玩家很自然会用最熟的语言
 * 去搜一个词。这里收了几十个人人都用得上的高频概念，覆盖
 * 西班牙语 / 法语 / 日语（假名）/ 韩语，值一律是**中文词**，
 * 由 vocab-search 再回查词库拿到拼音和等级。
 *
 * 只放我确认过的常用词；宁可少，也不要放半对半错的翻译。
 * 键会被做 ASCII 归一化（é → e、ñ → n），所以带重音和不带重音都能命中。
 */
export const WORD_ALIASES = {
  // ── 英语（用来纠正词库释义的偏义） ───────────────────────
  // CC-CEDICT 的英文释义按「首个义项」排，「花」只有 to spend、
  // 「书」只有 to write —— 玩家搜 flower / book 会搜不到最常用的那个词。
  // 这里把最常见的一批英文直接钉到最常用的中文词上。
  flower: '花', water: '水', fire: '火', sun: '太阳', moon: '月亮', star: '星星',
  sky: '天空', rain: '雨', snow: '雪', wind: '风', tree: '树', mountain: '山',
  river: '河', sea: '海', road: '路', book: '书', chair: '椅子', table: '桌子',
  door: '门', window: '窗户', house: '家', city: '城市', country: '国家',
  school: '学校', teacher: '老师', student: '学生', doctor: '医生', friend: '朋友',
  family: '家庭', mother: '妈妈', father: '爸爸', son: '儿子', child: '孩子',
  car: '汽车', train: '火车', plane: '飞机', boat: '船', money: '钱', time: '时间',
  food: '食物', apple: '苹果', milk: '牛奶', coffee: '咖啡', tea: '茶', rice: '米饭',
  meat: '肉', fish: '鱼', egg: '鸡蛋', hot: '热', cold: '冷', big: '大', small: '小',
  new: '新', old: '旧', good: '好', bad: '坏', happy: '快乐', sad: '难过',
  fast: '快', slow: '慢', eat: '吃', drink: '喝', sleep: '睡觉', run: '跑',
  speak: '说', read: '读', write: '写', see: '看', hear: '听', love: '爱',

  // ── 西班牙语 ──────────────────────────────────────────────
  gato: '猫', perro: '狗', agua: '水', fuego: '火', amor: '爱',
  libro: '书', mesa: '桌子', silla: '椅子', puerta: '门', ventana: '窗户',
  casa: '家', ciudad: '城市', pais: '国家', escuela: '学校', trabajo: '工作',
  tiempo: '时间', dinero: '钱', comida: '食物', manzana: '苹果', leche: '牛奶',
  cafe: '咖啡', te: '茶', arroz: '米饭', carne: '肉', pescado: '鱼',
  huevo: '鸡蛋', amigo: '朋友', familia: '家庭', madre: '妈妈', padre: '爸爸',
  hijo: '儿子', nino: '孩子', medico: '医生', profesor: '老师', estudiante: '学生',
  coche: '汽车', tren: '火车', avion: '飞机', barco: '船', camino: '路',
  playa: '海滩', montana: '山', rio: '河', arbol: '树', flor: '花',
  cielo: '天空', luna: '月亮', estrella: '星星', lluvia: '雨', nieve: '雪',
  viento: '风', caliente: '热', frio: '冷', grande: '大', pequeno: '小',
  nuevo: '新', viejo: '旧', bueno: '好', malo: '坏', feliz: '快乐',
  triste: '难过', rapido: '快', lento: '慢', comer: '吃', beber: '喝',
  dormir: '睡觉', correr: '跑', hablar: '说', leer: '读', escribir: '写',
  ver: '看', oir: '听',

  // ── 法语 ──────────────────────────────────────────────────
  chat: '猫', chien: '狗', eau: '水', feu: '火', amour: '爱',
  livre: '书', table: '桌子', chaise: '椅子', porte: '门', fenetre: '窗户',
  maison: '家', ville: '城市', pays: '国家', ecole: '学校', travail: '工作',
  temps: '时间', argent: '钱', nourriture: '食物', pomme: '苹果', lait: '牛奶',
  riz: '米饭', viande: '肉', poisson: '鱼', oeuf: '鸡蛋', ami: '朋友',
  famille: '家庭', mere: '妈妈', pere: '爸爸', frere: '哥哥', fils: '儿子',
  enfant: '孩子', medecin: '医生', professeur: '老师', etudiant: '学生',
  voiture: '汽车', train: '火车', avion: '飞机', bateau: '船', chemin: '路',
  plage: '海滩', montagne: '山', riviere: '河', arbre: '树', fleur: '花',
  ciel: '天空', lune: '月亮', etoile: '星星', pluie: '雨', neige: '雪',
  vent: '风', chaud: '热', froid: '冷', grand: '大', petit: '小',
  nouveau: '新', vieux: '旧', bon: '好', mauvais: '坏', heureux: '快乐',
  triste: '难过', rapide: '快', lent: '慢', manger: '吃', boire: '喝',
  dormir: '睡觉', courir: '跑', parler: '说', lire: '读', ecrire: '写',
  voir: '看', entendre: '听',

  // ── 日语（假名） ──────────────────────────────────────────
  ねこ: '猫', いぬ: '狗', みず: '水', ひ: '火', あい: '爱',
  ほん: '书', つくえ: '桌子', いす: '椅子', と: '门', まど: '窗户',
  いえ: '家', まち: '城市', くに: '国家', がっこう: '学校', しごと: '工作',
  じかん: '时间', おかね: '钱', たべもの: '食物', りんご: '苹果', ぎゅうにゅう: '牛奶',
  コーヒー: '咖啡', おちゃ: '茶', ごはん: '米饭', にく: '肉', さかな: '鱼',
  たまご: '鸡蛋', ともだち: '朋友', かぞく: '家庭', はは: '妈妈', ちち: '爸爸',
  むすこ: '儿子', こども: '孩子', いしゃ: '医生', せんせい: '老师', がくせい: '学生',
  くるま: '汽车', でんしゃ: '火车', ひこうき: '飞机', ふね: '船', みち: '路',
  はまべ: '海滩', やま: '山', かわ: '河', き: '树', はな: '花',
  そら: '天空', つき: '月亮', ほし: '星星', あめ: '雨', ゆき: '雪',
  かぜ: '风', あつい: '热', さむい: '冷', おおきい: '大', ちいさい: '小',
  あたらしい: '新', ふるい: '旧', よい: '好', わるい: '坏', しあわせ: '快乐',
  かなしい: '难过', はやい: '快', おそい: '慢', たべる: '吃', のむ: '喝',
  ねる: '睡觉', はしる: '跑', はなす: '说', よむ: '读', かく: '写',
  みる: '看', きく: '听',

  // ── 韩语 ──────────────────────────────────────────────────
  고양이: '猫', 개: '狗', 물: '水', 불: '火', 사랑: '爱',
  책: '书', 탁자: '桌子', 의자: '椅子', 문: '门', 창문: '窗户',
  집: '家', 도시: '城市', 나라: '国家', 학교: '学校', 일: '工作',
  시간: '时间', 돈: '钱', 음식: '食物', 사과: '苹果', 우유: '牛奶',
  커피: '咖啡', 차: '茶', 밥: '米饭', 고기: '肉', 물고기: '鱼',
  달걀: '鸡蛋', 친구: '朋友', 가족: '家庭', 어머니: '妈妈', 아버지: '爸爸',
  아들: '儿子', 아이: '孩子', 의사: '医生', 선생님: '老师', 학생: '学生',
  자동차: '汽车', 기차: '火车', 비행기: '飞机', 배: '船', 길: '路',
  해변: '海滩', 산: '山', 강: '河', 나무: '树', 꽃: '花',
  하늘: '天空', 달: '月亮', 별: '星星', 비: '雨', 눈: '雪',
  바람: '风', 뜨겁다: '热', 차갑다: '冷', 크다: '大', 작다: '小',
  새롭다: '新', 늙다: '旧', 좋다: '好', 나쁘다: '坏', 행복하다: '快乐',
  슬프다: '难过', 빠르다: '快', 느리다: '慢', 먹다: '吃', 마시다: '喝',
  자다: '睡觉', 달리다: '跑', 말하다: '说', 읽다: '读', 쓰다: '写',
  보다: '看', 듣다: '听'
};

/**
 * 反向表：中文 → 最常用的英文。
 * 词库释义按词典的首个义项排，「花」写的是 to spend —— 搜 flower 搜到花，
 * 卡片上却写着「花钱」，看着像搜错了。这张表覆盖最常见的那批词。
 * 只取纯英文键，而且先写优先（英语块在文件最前），法语/西语的同义词不会抢。
 */
export const EN_GLOSS = (() => {
  const out = Object.create(null);
  for (const [k, v] of Object.entries(WORD_ALIASES)) {
    if (!/^[a-z]+$/.test(k)) continue;
    if (!out[v]) out[v] = k;
  }
  return out;
})();
