"""Task 193: visual style library of «💌 Улюблені листівки 💌».

Each style is a media preference (purpose GENERATION). With visualVariety on, the generator gives
post N the style at position N mod len(STYLES), counted across all runs of the channel, so a style
never repeats within len(STYLES) consecutive posts. ordered() arranges the list so that any WINDOW
consecutive posts also differ in medium, palette family and lettering family.

A style sets only the look: medium, palette, lettering, composition and text treatment.
The subject comes from the sphere and topic (morning coffee, a sleepy fox, a snowy village...).
Styles marked ref=... were derived from the owner's reference cards (task 193 notes).
"""

WINDOW = 4

# (id, name, emoji, medium, palette, lettering, Ukrainian summary for the UI, prompt for the image model)
STYLES = [
    ('style-watercolor', 'Акварель', '🎨', 'paint', 'pastel', 'hand',
     'Ніжна акварель із розмивами та білим папером; рукописна антиква. Реф.: жінки з кавою на зимовому ґанку.',
     'Loose transparent watercolor on textured cold-press paper: soft wet-in-wet blooms, visible pigment granulation, white paper left as highlights. Palette: dusty rose, sage, warm ochre and pale blue. Lettering: elegant hand-written serif in deep plum ink, slightly irregular like a calligraphy pen. Composition: subject off-centre with airy empty paper around it.'),
    ('style-flat-vector-night', 'Flat-вектор', '🔷', 'graphic', 'cool-dark', 'sans',
     'Плаский вектор із простими формами без градієнтів; вузький гротеск великими літерами. Реф.: овечка драбиною до місяця.',
     'Flat vector illustration: clean geometric shapes, no gradients or texture, crisp edges and simple layered silhouettes. Palette: violet, indigo and lilac with one warm yellow accent. Lettering: tall condensed sans-serif in ALL CAPS, warm yellow, tight and bold. Composition: strong central symbol, symmetrical and poster-like.'),
    ('style-photo-plate', 'Фото з плашкою', '📷', 'photo', 'neutral', 'serif',
     'Справжнє затишне фото зблизька; напис тонкою антиквою на напівпрозорій білій плашці. Реф.: какао на в’язаному пледі.',
     'Natural lifestyle photograph, shallow depth of field, soft window light, real textures such as knit wool, linen and ceramic. Palette: cream, oatmeal, caramel and cocoa. Lettering: refined thin serif in dark brown on a rounded translucent white plate. Composition: close-up still life seen from above at 45 degrees.'),
    ('style-kawaii-dark', 'Kawaii на чорному', '🐱', 'graphic', 'mono', 'rounded',
     'Мила kawaii-тваринка кремового кольору на чорному тлі; округлий жирний шрифт жовтого кольору. Реф.: котик під місяцем.',
     'Cute kawaii character art: chubby round cream character with tiny dot eyes and blush, thick soft outlines, on a pure black background with a few simple stars. Palette: black, cream and lemon yellow only. Lettering: rounded heavy sans-serif in lemon yellow, playful bounce. Composition: small character centred low, lots of black space.'),
    ('style-sketch-engraving', 'Гравюра-скетч', '✒️', 'print', 'mono', 'mono',
     'Чорно-біла графіка пером, штрихування як у гравюрі; моноширинний шрифт друкарської машинки. Реф.: скетч із хрестом і чашками.',
     'Black ink pen sketch in the manner of an old engraving: cross-hatching, stippling and fine line work on off-white paper, no color. Lettering: typewriter monospace in black, slightly uneven ink. Composition: a small arrangement of everyday objects drawn as a study, generous margins.'),
    ('style-retro-card', 'Ретро-листівка', '📮', 'print', 'faded', 'script',
     'Вінтажна друкована листівка 1960-х, вицвілі кольори, растр; ретро-скрипт із тінню.',
     'Vintage 1960s printed greeting card: offset halftone dots, slightly misregistered colors, aged paper tone and soft edges. Palette: faded coral red, teal, mustard and cream. Lettering: retro brush script in coral with a cream offset drop shadow. Composition: cheerful central motif with decorative sprigs.'),
    ('style-paper-cut', 'Паперовий виріз', '✂️', '3d', 'green', 'display',
     'Багатошаровий вирізаний папір з тінями між шарами; літери теж вирізані з паперу.',
     'Layered paper-cut art: several stacked sheets of colored card with real cast shadows between layers, crisp cut edges and paper texture. Palette: emerald, mint, sage and white with a touch of gold. Lettering: chunky letters cut from white paper with a soft shadow beneath. Composition: depth from foreground layers framing the subject.'),
    ('style-oil-impasto', 'Масляний живопис', '🖼️', 'paint', 'warm', 'serif',
     'Олія густими мазками, видно фактуру полотна; класична антиква золотом.',
     'Oil painting with thick impasto brushwork and visible canvas texture, painterly light and rich glazes. Palette: deep amber, burnt sienna and ultramarine shadows. Lettering: classical engraved-style serif in warm gold with a thin dark outline. Composition: classical still life or scene lit from one side.'),
    ('style-clay-3d', '3D-пластилін', '🧸', '3d', 'bright', 'rounded',
     '3D-фігурки з пластиліну чи полімерної глини, відбитки пальців; об’ємні «надуті» літери.',
     'Handmade 3D claymation scene: plasticine figures with fingerprints and soft rounded forms, miniature set, soft studio light. Palette: candy colors, cherry red, sky blue, sunny yellow and mint. Lettering: puffy inflated 3D bubble letters in white with a colored rim. Composition: diorama seen slightly from above.'),
    ('style-neon', 'Неон', '💡', 'graphic', 'neon', 'neon',
     'Неонові трубки, що світяться на темній цегляній стіні; напис неоновим скриптом.',
     'Glowing neon sign art on a dark brick or night wall: bent glass tubes, colored glow and soft reflections, minimal background detail. Palette: hot pink, electric cyan and violet on near-black. Lettering: neon tube script in pink with cyan outline glow. Composition: the subject drawn as a neon line icon, centred.'),
    ('style-petrykivka', 'Петриківський розпис', '🌺', 'folk', 'folk', 'display',
     'Український петриківський розпис: квіти-«півники», калина, завитки; декоративний орнаментальний шрифт.',
     'Ukrainian Petrykivka decorative folk painting: brush-stroke flowers, viburnum berries, curling leaves and birds painted with single confident strokes. Palette: vermilion, black, golden yellow and leaf green on a warm cream ground. Lettering: ornate folk display letters in vermilion with small painted flourishes. Composition: a symmetric floral wreath or garland around the subject.'),
    ('style-crystal-gold', 'Кришталь і золото', '✨', '3d', 'jewel', 'script',
     'Кришталеві скляні фігурки, зорі й іскри на темно-синьому; золота каліграфія. Реф.: «Бажаю Доброї Ночі!».',
     'Glossy crystal and glass objects with sparkling refractions, tiny lights and golden glitter, dark navy background with soft bokeh. Palette: navy, ice blue, silver and rich gold. Lettering: flowing gold calligraphy script with a subtle metallic sheen. Composition: glittering objects grouped in the lower part of the card.'),
    ('style-photo-sign', 'Фото з дерев’яною табличкою', '🪵', 'photo', 'neutral', 'hand',
     'Реалістичне фото природи (пташки, гілки, сніг); напис рукописом на дерев’яній табличці. Реф.: синички на сніжній гілці.',
     'Realistic nature photograph with crisp detail and natural light, for example birds on a branch, frost or flowers, background softly blurred. Palette: natural snow white, wood brown and the true colors of the subject. Lettering: hand-painted white script on a small rustic wooden sign hanging in the scene. Composition: subject sharp in the middle ground, sign near the band.'),
    ('style-line-minimal', 'Мінімалізм лінією', '〰️', 'graphic', 'neutral', 'sans',
     'Мінімалістичний малюнок однією тонкою лінією на світлому тлі; тонкий гротеск з розрядкою.',
     'Minimal continuous single-line drawing in dark charcoal on warm off-white, with one flat accent shape in terracotta. Lots of negative space. Lettering: thin elegant sans-serif in spaced capitals, charcoal. Composition: small line drawing centred, very calm and modern.'),
    ('style-chalkboard', 'Крейда на дошці', '🖍️', 'hand', 'chalk', 'hand',
     'Кольорова крейда на темно-зеленій шкільній дошці; рукописні крейдяні літери.',
     'Colored chalk drawing on a dark green school chalkboard: dusty chalk strokes, smudges and hand-drawn doodles. Palette: chalk white, pastel pink, yellow and sky blue on bottle green. Lettering: hand-lettered chalk script mixed with chalk capitals, slightly rough edges. Composition: doodled frame of small motifs around the subject.'),
    ('style-collage', 'Колаж-скрапбук', '📎', 'mixed', 'earthy', 'mono',
     'Колаж: вирізки з паперу, крафт, марки, скотч, засушені квіти; шрифт штампа на паперовій бирці.',
     'Scrapbook collage: torn kraft paper, vintage stamps, washi tape, pressed flowers, fabric scraps and photo cut-outs layered with shadows. Palette: kraft brown, sepia, mustard and dusty blue. Lettering: rubber-stamp serif printed on a paper tag tied with twine. Composition: layered pieces overlapping around a central cut-out.'),
    ('style-embroidery', 'Вишивка хрестиком', '🧵', 'folk', 'folk', 'display',
     'Українська вишивка хрестиком на льоні, червоно-чорні нитки; літери теж вишиті.',
     'Cross-stitch embroidery on natural linen: visible stitches and thread texture, Ukrainian geometric ornament border elements. Palette: red and black thread with touches of gold on oatmeal linen. Lettering: letters stitched in red cross-stitch, pixel-like and bold. Composition: embroidered motif in the centre with an ornamental band.'),
    ('style-fairy-painting', 'Казковий цифровий живопис', '🦌', 'digital', 'cool', 'brush',
     'Казковий зимовий чи лісовий цифровий живопис; кистьовий шрифт з білим контуром. Реф.: олені в сніжному лісі.',
     'Storybook digital painting of a magical forest or village, soft painterly brushwork, gentle snowfall or floating petals, glowing windows. Palette: icy teal, silver blue, white and a warm lantern orange. Lettering: bold brush script in deep red with a thick white outline. Composition: wide scene with a path leading to the subject.'),
    ('style-bright-still-life', 'Світлий натюрморт', '🍒', 'paint', 'light', 'serif',
     'Світлий, майже білий натюрморт із червоними акцентами (ягоди, снігурі, чашка); класична антиква. Реф.: снігурі й червона чашка.',
     'Bright high-key painted still life: white and pale grey surroundings with a few saturated red accents such as berries, birds or a cup, soft daylight. Palette: white, pale grey, cherry red and pine green. Lettering: classic book serif in dark cherry red, upright and calm. Composition: objects on a white table, lots of light.'),
    ('style-silhouette-outline', 'Силует і контурний шрифт', '🟣', 'graphic', 'cool-dark', 'outline',
     'Силует на однотонному тлі у дві фарби; напис контурним (outline) шрифтом. Реф.: фіолетовий кіт «На добраніч!».',
     'Duotone silhouette art: one solid dark silhouette of the subject against a smooth two-tone gradient sky, a few simple shapes such as the moon or leaves. Palette: deep purple and lavender, or the season equivalent in two tones. Lettering: outline-only display letters with hollow centres in light lavender. Composition: silhouette at the bottom, sky above.'),
    ('style-botanical', 'Ботанічна гравюра', '🌿', 'print', 'earthy', 'script',
     'Старовинна ботанічна гравюра, розфарбована вручну; англійська каліграфія з наклоном.',
     'Antique botanical engraving, hand-colored: fine etched lines, delicate washes of color and aged paper. Palette: sepia, olive, muted rose and faded blue. Lettering: slanted copperplate script in dark sepia ink. Composition: specimen-style arrangement of plants with the main subject.'),
    ('style-isometric', 'Ізометрична мініатюра', '🏠', '3d', 'pastel', 'sans',
     'Мініатюрна ізометрична 3D-сцена, ніби іграшкова; геометричний жирний гротеск.',
     'Isometric 3D miniature: a tiny cosy scene on a floating square base, soft global illumination and pastel materials, toy-like proportions. Palette: soft teal, peach, cream and coral. Lettering: bold geometric sans-serif in deep teal. Composition: isometric diorama centred with empty soft background.'),
    ('style-gouache-book', 'Гуаш дитячої книжки', '📚', 'paint', 'bright', 'hand',
     'Матова гуаш як у сучасній дитячій книжці, наївні форми; грайливі рукописні великі літери.',
     'Matte gouache illustration like a modern picture book: flat opaque color, naive shapes, visible dry brush texture, playful characters. Palette: mustard, teal, coral and off-white. Lettering: playful hand-drawn capitals in coral with uneven baselines. Composition: character in action, simple background shapes.'),
    ('style-stained-glass', 'Вітраж', '⛪', 'graphic', 'jewel', 'display',
     'Вітраж зі свинцевими контурами, крізь скло світить сонце; літери в тій самій техніці.',
     'Stained glass window: jewel-colored glass pieces divided by dark lead lines, light shining through with a soft glow. Palette: ruby, sapphire, emerald and amber. Lettering: bold display letters made of light amber glass with dark lead outlines. Composition: arched window shape with the subject in the centre.'),
    ('style-risograph', 'Різографія', '🖨️', 'print', 'neon', 'sans',
     'Ризографічний друк у дві фарби, зерно й зсув кольорів; жирний гротеск.',
     'Risograph print: two spot colors with grainy texture, slight misregistration and overprint where colors overlap. Palette: fluorescent pink and medium blue on white paper. Lettering: heavy grotesque sans-serif in fluorescent pink. Composition: bold graphic shapes, simplified subject, poster balance.'),
    ('style-golden-photo', 'Фото в золотій годині', '🌅', 'photo', 'warm', 'serif',
     'Кінематографічне фото в теплому світлі заходу чи світанку, боке; біла курсивна антиква.',
     'Cinematic photograph at golden hour: warm low sun, long soft shadows, rich bokeh and lens glow, natural candid moment. Palette: amber, honey gold and soft peach. Lettering: elegant white italic serif with a gentle shadow. Composition: subject backlit by the sun, horizon low.'),
    ('style-ink-wash', 'Туш і розмив', '🖌️', 'paint', 'mono', 'brush',
     'Малюнок тушшю з розмивами, багато порожнього простору, одна червона печатка-акцент; чорний кистьовий шрифт.',
     'Ink wash painting: expressive black ink strokes and grey washes on rice paper, lots of empty space, one small red seal-like accent. Palette: ink black, greys and one vermilion accent. Lettering: bold black brush calligraphy in Cyrillic with dry-brush edges. Composition: asymmetric, subject at one side, emptiness elsewhere.'),
    ('style-art-nouveau', 'Модерн', '🪷', 'print', 'earthy', 'display',
     'Декоративний плакат у стилі модерну: плавні лінії, орнаментальна рамка-арка; орнаментальні літери модерну.',
     'Art nouveau decorative poster: flowing organic lines, ornamental arch frame, floral motifs and flat muted colors with fine outlines. Palette: olive, dusty rose, cream and antique gold. Lettering: ornamental art nouveau display letters in antique gold. Composition: subject framed by a decorative arch.'),
    ('style-classic-glow', 'Класична сяюча листівка', '💌', 'digital', 'warm', 'script',
     'Класична яскрава листівка, як у каналі: насичена детальна ілюстрація з сяйвом, боке й іскорками; біла каліграфія з тінню.',
     'Classic Ukrainian greeting card look: luminous, saturated, richly detailed digital painting with warm glow, soft bokeh and sparkles, cosy magical mood. Palette: warm gold, rose and deep evening blue. Lettering: flowing white calligraphy script with a soft dark shadow. Composition: one charming focal subject in the lower part, glowing background.'),
]


def ordered(styles=STYLES, window=WINDOW):
    """Depth-first order: no two styles within `window` consecutive posts (cyclically) share medium, palette or lettering."""
    n, out, used = len(styles), [], set()

    def clash(a, b):
        return any(a[k] == b[k] for k in (3, 4, 5))

    def weight(style):
        return sum(sum(other[k] == style[k] for other in styles) for k in (3, 4, 5))

    candidates = sorted(enumerate(styles), key=lambda item: -weight(item[1]))

    def place():
        if len(out) == n:
            return True
        for index, style in candidates:
            if index in used or any(clash(style, other) for other in out[-(window - 1):]):
                continue
            wrap = window - 1 - (n - 1 - len(out))
            if wrap > 0 and any(clash(style, other) for other in out[:wrap]):
                continue
            out.append(style)
            used.add(index)
            if place():
                return True
            out.pop()
            used.discard(index)
        return False

    if not place():
        raise ValueError('style library is too uniform for the anti-repeat window')
    return out


def conflicts(styles, window=WINDOW):
    n = len(styles)
    return [(i, (i + d) % n, k) for i in range(n) for d in range(1, window) for k in (3, 4, 5)
            if styles[i][k] == styles[(i + d) % n][k]]


def media_preferences():
    styles = ordered()
    return [{
        'id': sid, 'name': name, 'emoji': emoji, 'purpose': 'GENERATION', 'references': [],
        'description': summary[:500], 'generationDescription': prompt[:1200], 'searchDescription': '',
    } for sid, name, emoji, _medium, _palette, _lettering, summary, prompt in styles]


if __name__ == '__main__':
    order = ordered()
    for index, style in enumerate(order):
        print(index, style[0], style[3], style[4], style[5])
    print('conflicts within window', WINDOW, ':', conflicts(order))
