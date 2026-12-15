"""Task 191: AI-posting settings of «💌 Улюблені листівки 💌», built from the channel's real posts.

Run: python3 build-ulyubleni-lystivky.py <current-config.json> > new-config.json
Keeps the channel's own fields (watermark, sources, avoidances) and replaces the editorial part.
Ids of the four day-part spheres and of the holiday sphere/rubric are kept, so task 190 can match them on prod.
"""
import json, os, sys

cfg = json.load(open(sys.argv[1]))

MORNING, DAY, EVENING, NIGHT = (
    '585f728b-6391-4a1c-8c12-4a7eeaa7c55b', '5059ec72-3510-4795-9e02-b7436750da21',
    '2219ea19-8629-493b-bac8-fba214162a55', '74c9b71c-1829-4a86-a03f-9a0c44aca617')
HOLIDAY_SPHERE, HOLIDAY_RUBRIC = 'postcard-4f1a8525ca6027663357a9b7', 'postcard-a02eed40e00b601afbeb0597'
LENGTH = 'postcard-caption'

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ulyubleni_lystivky_styles import media_preferences  # noqa: E402

# Task 193: 29 rendering styles rotated post by post (visualVariety); spheres only choose the subject.
media = media_preferences()

def child(cid, parent, name, emoji, pref, desc):
    return {'id': cid, 'name': name, 'tier': 'SECONDARY', 'emoji': emoji, 'sources': [], 'parentId': parent,
            'description': desc, 'emojiIconId': None, 'mediaPreferenceId': pref}

spheres = [
    {'id': MORNING, 'name': 'Ранок', 'tier': 'PRIMARY', 'emoji': '☀️', 'sources': [], 'parentId': None, 'emojiIconId': None, 'mediaPreferenceId': 'style-watercolor',
     'description': 'Ранкові листівки, публікація о 9:10 за Києвом. Заголовок «Доброго ранку!», «Доброго зимового ранку!», «Щасливого понеділка!», «Тихого недільного ранку!». Побажання легкого початку дня, гарних новин, тепла й сил. Емодзі: ☕ ☀️ 🫖 🌸 ❄️ 🧤.'},
    {'id': DAY, 'name': 'День', 'tier': 'PRIMARY', 'emoji': '🌼', 'sources': [], 'parentId': None, 'emojiIconId': None, 'mediaPreferenceId': 'style-fairy-painting',
     'description': 'Денні листівки, 12:10 за Києвом. Заголовок «Гарного дня!», «Мирного дня!», «Благословенного дня!», «Гарного зимового дня!». Побажання маленьких радощів, добрих зустрічей, миру й здоров’я. Емодзі: 💛 🤍 🕊️ 🙏 ❄️ 🏡 🐿️.'},
    {'id': EVENING, 'name': 'Вечір', 'tier': 'PRIMARY', 'emoji': '🕯️', 'sources': [], 'parentId': None, 'emojiIconId': None, 'mediaPreferenceId': 'style-photo-plate',
     'description': 'Вечірні листівки, 17:10 за Києвом. Заголовок «Доброго вечора!», «Затишного вечора!», «Спокійного вечора!», «Гарного вечора!». Побажання відпочинку, тепла вдома, тиші й безпеки для близьких. Емодзі: 🕯️ 🤍 🧶 ☕ 🌆 🐾 🦌.'},
    {'id': NIGHT, 'name': 'Ніч', 'tier': 'PRIMARY', 'emoji': '🌙', 'sources': [], 'parentId': None, 'emojiIconId': None, 'mediaPreferenceId': 'style-silhouette-outline',
     'description': 'Нічні листівки, 20:10 за Києвом. Заголовок «На добраніч!», «Солодких снів!», «Тихої ночі!», «Мирної ночі!», «Добрих снів!». Побажання спокою, міцного сну, захисту дому, казкових снів. Емодзі: 🌙 ⭐ ✨ 💜 🕊️ 🦊 🐈‍⬛.'},
    child('postcard-m-coffee', MORNING, 'Ранкова кава й квіти', '☕', 'style-watercolor', 'Чашка кави, какао чи чаю з парою або латте-артом; букет (троянди, півонії, бузок, тюльпани, соняшники) чи кошик квітів; підвіконня, серветка, круасан; за вікном пора року.'),
    child('postcard-m-animals', MORNING, 'Ранкові тваринки', '🐿️', 'style-gouache-book', 'Мила тваринка (кошеня, їжачок, білочка, лисеня, ведмежа, зайчик, совеня, снігур) прокидається, п’є какао, тримає квітку, дивиться у вікно.'),
    child('postcard-m-landscape', MORNING, 'Ранок за вікном', '🌅', 'style-fairy-painting', 'Сезонний ранковий пейзаж: схід сонця над засніженим селом, річкою, полем лаванди чи соняшників, квітучий сад.'),
    child('postcard-d-landscape', DAY, 'Прогулянка пори року', '🍂', 'style-fairy-painting', 'Сезонна природа вдень: стежка в парку, засніжене село з церквою, осінні клени, весняний цвіт, лавка, ліхтар.'),
    child('postcard-d-flowers', DAY, 'Квіти дня', '💐', 'style-watercolor', 'Букет або кошик квітів, можна з чашкою.'),
    child('postcard-d-animals', DAY, 'Тваринки на прогулянці', '🦔', 'style-gouache-book', 'Тваринка гуляє, грається в снігу чи листі.'),
    child('postcard-d-blessing', DAY, 'Благословенного дня', '🕊️', 'style-stained-glass', 'Світлі мотиви віри й миру.'),
    child('postcard-e-cozy', EVENING, 'Вечірній затишок', '🧶', 'style-photo-plate', 'Вечірній інтер’єр: камін чи свічки, в’язаний плед, чайник і чашки, гірлянди, книги, кіт на кріслі, вікно з вечірнім снігом.'),
    child('postcard-e-animals', EVENING, 'Вечірні тваринки', '🦊', 'style-gouache-book', 'Тваринка під пледом, біля каміна, з чашкою.'),
    child('postcard-e-lights', EVENING, 'Вечірні вогники', '🌆', 'style-fairy-painting', 'Вечірнє село чи місто з ліхтарями й вікнами.'),
    child('postcard-n-sky', NIGHT, 'Місяць і зорі', '🌙', 'style-silhouette-outline', 'Великий місяць і зорі; кошеня спить на місяці, овечка йде драбинкою до місяця, коти на даху, ліхтар над засніженою вуличкою, хмарки-подушки.'),
    child('postcard-n-animals', NIGHT, 'Сонні тваринки', '🐻', 'style-gouache-book', 'Тваринка солодко спить.'),
    child('postcard-n-angel', NIGHT, 'Мирної ночі', '👼', 'style-stained-glass', 'Маленький ангел над будиночком, свічка й калина, білий голуб миру, сільський храм; без смутку й військових мотивів.'),
    {'id': HOLIDAY_SPHERE, 'name': 'Свята та важливі дати', 'tier': 'SECONDARY', 'emoji': '🎁', 'sources': [], 'parentId': None, 'emojiIconId': None, 'mediaPreferenceId': 'style-classic-glow',
     'description': 'Листівки до найближчих українських свят і пам’ятних дат. Ураховуй день, сезон, доречний тон і конкретний символ свята. Перевіряй дату та правопис заголовка.'},
]

def rubric(rid, sphere, name, emoji, desc, goal='Пересилання близьким і реакції'):
    return {'id': rid, 'name': name, 'emoji': emoji, 'sphereId': sphere, 'lengthIds': [LENGTH], 'description': desc, 'goal': goal, 'emojiIconId': None}

rubrics = [
    rubric('894b227e-6af8-4f35-86b5-c42d7a3623fc', 'postcard-m-coffee', 'Доброго ранку', '☕', 'Заголовок «Доброго ранку!» або «Доброго ранку й смачної кави!». Побажання на початок дня: тепло, добра звістка, усмішка.'),
    rubric('postcard-r-weekday', 'postcard-m-coffee', 'Ранок дня тижня', '📅', 'Заголовок з днем тижня: «Щасливого понеділка!», «Гарної п’ятниці!», «Тихого недільного ранку!». Тільки якщо день тижня відомий з дати публікації.'),
    rubric('postcard-7426c5d11579bbc9bc3857d7', 'postcard-m-animals', 'Ранковий привіт для своїх', '☀️', 'Звертання до рідних: «Доброго ранку, рідні!». Тваринка з чашкою чи квіткою.'),
    rubric('postcard-r-season-morning', 'postcard-m-landscape', 'Сезонний ранок', '❄️', 'Заголовок з порою року: «Доброго зимового ранку!», «Теплого осіннього ранку!». Морозні візерунки, сонце, сніг, перші квіти.'),
    rubric('c7593e5b-f5d4-45b4-837b-1687800ea056', 'postcard-d-landscape', 'Гарного дня', '💛', 'Заголовок «Гарного дня!» або «Гарного зимового дня!». Побажання маленьких радощів і приємної прогулянки.'),
    rubric('postcard-r-peaceful-day', 'postcard-d-flowers', 'Мирного дня', '🤍', 'Заголовок «Мирного дня!» або «Світлого дня!». Затишок, добрі новини, теплі зустрічі.'),
    rubric('postcard-r-day-animals', 'postcard-d-animals', 'Чудового настрою', '🐿️', 'Заголовок «Чудового настрою!» або «Гарного дня!». Тваринка в кумедній, але милій ситуації.'),
    rubric('postcard-r-blessed-day', 'postcard-d-blessing', 'Благословенного дня', '🙏', 'Заголовок «Благословенного дня!». Мир у домі, спокій у серці, Божа опіка. Тон світлий, без проповіді.'),
    rubric('2b900afc-6fd7-4beb-b739-e67ec7625bdd', 'postcard-e-cozy', 'Доброго вечора', '🕯️', 'Заголовок «Доброго вечора!» або «Доброго зимового вечора!». Плед, чай, тиша, вдома тепло.'),
    rubric('postcard-r-cozy-evening', 'postcard-e-animals', 'Затишного вечора', '🧸', 'Заголовок «Затишного вечора!». Тваринка під пледом або біля каміна, турботи позаду.'),
    rubric('postcard-r-calm-evening', 'postcard-e-lights', 'Спокійного вечора', '🌆', 'Заголовок «Спокійного вечора!» або «Гарного вечора!». Світло у вікнах, вогники, безпека близьких.'),
    rubric('39c9edbb-9bc7-41b7-840e-d48bb160f2ca', 'postcard-n-sky', 'На добраніч', '🌙', 'Заголовок «На добраніч!» або «Добраніч!». Спокій, міцний сон, нові сили зранку.'),
    rubric('postcard-7080c256ebdabdd3db176ba4', 'postcard-n-animals', 'Солодких снів', '✨', 'Заголовок «Солодких снів!» або «Добрих снів!». Сонна тваринка, казкові сни.'),
    rubric('postcard-r-peaceful-night', 'postcard-n-angel', 'Мирної ночі', '🕊️', 'Заголовок «Мирної ночі!» або «Тихої ночі!». Захист дому, янголи бережуть спокій.'),
    rubric(HOLIDAY_RUBRIC, HOLIDAY_SPHERE, 'Святкові листівки', '🎁', 'Листівки до найближчих українських свят і пам’ятних дат. Заголовок — назва свята з привітанням («З Різдвом Христовим!», «З Днем святого Миколая!»). Перевіряй дату й правопис.', 'Подарувати щире привітання, яке хочеться переслати близьким.'),
]

cfg.update({
    'language': 'uk',
    'topic': 'Улюблені листівки — щоденні українські листівки-привітання для пересилання рідним: доброго ранку, гарного дня, доброго вечора, на добраніч і свята. Кожен пост — листівка щоразу в іншому стилі з великим написом-привітанням і одне тепле побажання в підписі.',
    'audience': 'Українці 35–70+, переважно жінки: мами, бабусі, подруги, які щодня пересилають листівки рідним, друзям і в родинні чати. Цінують тепло, мир, віру, затишок дому, природу й милих тваринок; не люблять складних текстів.',
    'style': ('Підпис — один жирний рядок 40–110 символів (найкраще пересилають 45–70): заголовок-привітання з «!» (2–5 слів: «Доброго ранку!», «Затишного вечора!», «На добраніч!»), '
              'далі одне конкретне побажання з «Нехай», «Хай» або «Бажаю» і рівно один емодзі в кінці (☕ 🌙 🕯️ ❄️ 🤍 🕊️ 🦊). '
              'Час доби збігається з рубрикою; пора року — з датою (взимку сніг, мороз, плед; восени листя; навесні цвіт; влітку сонце). '
              'Пиши просто, тепло, як людина людині, на «ви» або без звертання; іноді «рідні». Найкраще заходять мир, спокій, безпека дому, затишок, гарячий напій, маленькі радощі. '
              'Не описуй у підписі, що намальовано на картинці (тварин, предмети): підпис — побажання людині. Не роби: віршів, цитат, порад, кількох побажань, хештегів, реклами, політики, війни прямо, сумних тем, канцеляриту, повторів «тепла й затишку» в кожному пості, '
              'ту саму фразу двічі за тиждень, привітання не тієї пори доби.')[:1200],
    'visualStyle': ('Листівка з великим написом-привітанням на спокійній ділянці й одним зрозумілим героєм або натюрмортом за сферою. '
                    'Техніку, палітру, шрифт і композицію задає стиль з бібліотеки «Предпочтения к медиа»: 29 стилів по черзі, '
                    'жоден стиль не повторюється 29 постів поспіль, а техніка, палітра й шрифт — 4 пости поспіль. Без дрібного тексту, логотипів і помилок у літерах.')[:850],
    'emojiPolicy': 'end',
    'hashtags': 'disabled',
    'ending': '',
    'imageMode': 'ai',
    'visualVariety': True,
    'variedLength': False,
    'historyMode': 'all',
    'mediaPreferences': media,
    'spheres': spheres,
    'rubrics': rubrics,
    'lengths': [{'id': LENGTH, 'name': 'Листівка', 'emoji': '💌', 'minCharacters': 40, 'maxCharacters': 110}],
    'sphereWeights': {MORNING: 25, DAY: 25, EVENING: 25, NIGHT: 25, HOLIDAY_SPHERE: 0},
})
json.dump(cfg, sys.stdout, ensure_ascii=False, indent=1)
