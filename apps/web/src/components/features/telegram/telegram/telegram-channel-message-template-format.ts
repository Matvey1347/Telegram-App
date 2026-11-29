import type {
  TelegramMessageTemplateChannelSource,
  TelegramMessageTemplatePriceRounding,
  TelegramMessageTemplateViewsRounding,
  TelegramMessageTemplateGroupMode,
} from "@telegram-system/shared";

export const DEFAULT_CHANNEL_MESSAGE_TEMPLATE = `{{#channels}}
{{emoji}} [{{title}}]({{invite_link}}){{#tgstat}} - [TgStat]({{tgstat_url}}){{/tgstat}}
{{#products}}
{{product_name}} - **{{product_price}}{{product_currency}}**
{{/products}}

{{/channels}}`;

export type TelegramChannelMessageTemplatePriceMode = "PUBLIC" | "INTERNAL_CPM";

const PUBLIC_PRICE_TOKEN = "{{product_price}}";
const INTERNAL_PRICE_TOKEN = "{{product_internal_price}}";

export type TelegramChannelMessageTemplateLayout = {
  showEmoji: boolean;
  titleLinkMode: "EMBEDDED" | "SEPARATE";
  showProductViews: boolean;
  showTgStat: boolean;
  showDescription: boolean;
  separateChannels: boolean;
};

export const DEFAULT_CHANNEL_MESSAGE_TEMPLATE_LAYOUT: TelegramChannelMessageTemplateLayout =
  {
    showEmoji: true,
    titleLinkMode: "EMBEDDED",
    showProductViews: false,
    showTgStat: true,
    showDescription: false,
    separateChannels: true,
  };

export function readTelegramChannelMessageTemplateLayout(
  template: string,
): TelegramChannelMessageTemplateLayout {
  return {
    showEmoji: template.includes("{{emoji}}"),
    titleLinkMode: template.includes("[{{title}}]({{invite_link}})")
      ? "EMBEDDED"
      : "SEPARATE",
    showProductViews:
      template.includes("{{product_expected_views}}") ||
      template.includes("{{views}}"),
    showTgStat: template.includes("{{tgstat_url}}"),
    showDescription: template.includes("{{description}}"),
    separateChannels: /\{\{\/products\}\}\r?\n\s*\r?\n\{\{\/channels\}\}/.test(
      template,
    ),
  };
}

export function buildTelegramChannelMessageTemplate(
  layout: TelegramChannelMessageTemplateLayout,
) {
  const title =
    layout.titleLinkMode === "EMBEDDED"
      ? "[{{title}}]({{invite_link}})"
      : "{{title}} — {{invite_link}}";
  const heading = [
    `${layout.showEmoji ? "{{emoji}}" : ""}${layout.showEmoji && title ? " " : ""}${title}`,
    layout.showTgStat ? "{{#tgstat}}- [TgStat]({{tgstat_url}}){{/tgstat}}" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const description = layout.showDescription
    ? "\n{{#description}}{{description}}{{/description}}"
    : "";
  const productViews = layout.showProductViews
    ? "{{#views}} · {{views_emoji}} {{product_expected_views}}{{/views}}"
    : "";
  const channelGap = layout.separateChannels ? "\n\n" : "\n";
  return `{{#channels}}
${heading}${description}
{{#products}}
{{product_name}} - **{{product_price}}{{product_currency}}**${productViews}
{{/products}}${channelGap}{{/channels}}`;
}

export function readTelegramChannelMessageTemplatePriceMode(
  template: string,
): TelegramChannelMessageTemplatePriceMode {
  return template.includes(INTERNAL_PRICE_TOKEN) ? "INTERNAL_CPM" : "PUBLIC";
}

export function rewriteTelegramChannelMessageTemplatePriceMode(
  template: string,
  mode: TelegramChannelMessageTemplatePriceMode,
) {
  const nextToken =
    mode === "INTERNAL_CPM" ? INTERNAL_PRICE_TOKEN : PUBLIC_PRICE_TOKEN;
  return template.replace(/{{#products}}([\s\S]*?){{\/products}}/g, (block) =>
    block
      .split(PUBLIC_PRICE_TOKEN)
      .join(nextToken)
      .split(INTERNAL_PRICE_TOKEN)
      .join(nextToken),
  );
}

type TemplateRenderOptions = {
  channelOrder?: string[];
  groupChannels?: boolean;
  groupMode?: TelegramMessageTemplateGroupMode;
  channelGroupLabels?: Record<string, string>;
  channelGroupHeaderTemplate?: string | null;
  introText?: string | null;
  audienceSummaryTemplate?: string | null;
  outroText?: string | null;
  overrideInviteLinks?: boolean;
  inviteLinkOverrides?: Record<string, string>;
  excludedProductNames?: string[];
  showProductViews?: boolean;
  viewProductNames?: string[];
  showTotalViews?: boolean;
  viewsEmoji?: string;
  totalViewsLabel?: string;
  viewsRounding?: TelegramMessageTemplateViewsRounding;
  priceRounding?: TelegramMessageTemplatePriceRounding;
  productNameOverrides?: Record<string, string>;
  bundleOfferEnabled?: boolean;
  bundleDiscountPercent?: number;
  bundleBasePriceOverrides?: Record<string, string>;
  bundleOfferTemplate?: string | null;
  priceCurrency?: string;
  targetTotal?: string | null;
};

const stripTitleEmoji = (value: string) =>
  value
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
    .replace(/\s{2,}/g, " ")
    .trim();

function replaceToken(source: string, name: string, value: string) {
  return source.split(`{{${name}}}`).join(value);
}

function renderProducts(
  source: string,
  channel: TelegramMessageTemplateChannelSource,
  options: {
    excludedProductNames: ReadonlySet<string>;
    priceRounding: TelegramMessageTemplatePriceRounding;
    productNameOverrides: Record<string, string>;
    hideProductName: boolean;
    priceCurrency?: string;
    targetPrices?: Map<string, string>;
    showProductViews?: boolean;
    viewProductNames: ReadonlySet<string>;
    viewsEmoji: string;
    viewsRounding: TelegramMessageTemplateViewsRounding;
  },
) {
  return source.replace(
    /{{#products}}([\s\S]*?){{\/products}}/g,
    (_match, productBody: string) => {
      const leadingBreaks = productBody.match(/^(?:\r?\n)+/)?.[0] || "";
      const trailingBreaks = productBody.match(/(?:\r?\n)+$/)?.[0] || "";
      const rowTemplate = productBody.slice(
        leadingBreaks.length,
        trailingBreaks.length ? -trailingBreaks.length : undefined,
      );
      const beforeRows = leadingBreaks.replace(/^\r?\n/, "");
      const afterRows = trailingBreaks.replace(/\r?\n$/, "");
      const rows = channel.products
        .filter(
          (product) =>
            (!options.excludedProductNames.has(
              product.name.toLocaleLowerCase(),
            ) &&
              (Boolean(product.price) ||
                rowTemplate.includes(INTERNAL_PRICE_TOKEN))) ||
            (options.showProductViews &&
              options.viewProductNames.has(product.name) &&
              channel.viewsPerPost != null),
        )
        .map((product) => {
          let rendered = rowTemplate;
          const showPrice = !options.excludedProductNames.has(
            product.name.toLocaleLowerCase(),
          );
          const showViews =
            Boolean(options.showProductViews) &&
            options.viewProductNames.has(product.name);
          if (!showPrice) {
            rendered = rendered.replace(
              /\s*(?:—|-)\s*\*\*{{product_(?:internal_)?price}}\s*{{product_currency}}\*\*(?:\s*·\s*)?/g,
              "",
            );
          }
          if (!showViews) {
            rendered = rendered.replace(/{{#views}}[\s\S]*?{{\/views}}/g, "");
          }
          if (options.hideProductName) {
            rendered = rendered.replace(
              /{{product_name}}(?:\s*(?:—|-|:)\s*)?/,
              "",
            );
          }
          rendered = rendered.replace(
            /{{#views}}([\s\S]*?){{\/views}}/g,
            channel.viewsPerPost == null ? "" : "$1",
          );
          rendered = replaceToken(
            rendered,
            "product_name",
            options.productNameOverrides[product.name] || product.name,
          );
          rendered = replaceToken(
            rendered,
            "product_price",
            roundPrice(
              options.targetPrices?.get(`${channel.id}\u0000${product.name}`) ||
                product.price ||
                "—",
              options.priceRounding,
            ),
          );
          rendered = replaceToken(
            rendered,
            "product_internal_price",
            roundPrice(
              options.targetPrices?.get(`${channel.id}\u0000${product.name}`) ||
                product.internalPrice ||
                "—",
              options.priceRounding,
            ),
          );
          rendered = replaceToken(
            rendered,
            "product_expected_views",
            product.expectedViews == null
              ? "—"
              : roundViews(
                  product.expectedViews,
                  options.viewsRounding,
                ).toLocaleString(),
          );
          rendered = replaceToken(rendered, "views_emoji", options.viewsEmoji);
          rendered = replaceToken(
            rendered,
            "product_public_cpm",
            product.publicCpm || "—",
          );
          rendered = replaceToken(
            rendered,
            "product_internal_cpm",
            product.internalCpm || "—",
          );
          return replaceToken(
            rendered,
            "product_currency",
            options.priceCurrency || product.currency,
          );
        })
        .join("\n");
      return rows ? `${beforeRows}${rows}${afterRows}` : "";
    },
  );
}

function roundPrice(value: string, mode: TelegramMessageTemplatePriceRounding) {
  if (mode === "NONE") return value;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return value;
  const step = mode === "NEAREST_5" ? 5 : 10;
  return String(Math.round(numeric / step) * step);
}

function roundViews(value: number, mode: TelegramMessageTemplateViewsRounding) {
  if (mode === "NONE") return value;
  const step = mode === "NEAREST_10" ? 10 : mode === "NEAREST_100" ? 100 : 1000;
  return Math.round(value / step) * step;
}

export function resolveTemplateInviteLink(channel: TelegramMessageTemplateChannelSource, overrideId?: string) {
  return channel.inviteLinks.find((link) => link.id === overrideId) ??
    channel.inviteLinks.find((link) => link.isPublicForChannel) ??
    channel.inviteLinks.find((link) => link.isDefault) ??
    channel.inviteLinks[0];
}

function renderChannel(
  source: string,
  channel: TelegramMessageTemplateChannelSource,
  inviteLinkOverrides: Record<string, string>,
  overrideInviteLinks: boolean,
  excludedProductNames: ReadonlySet<string>,
  priceRounding: TelegramMessageTemplatePriceRounding,
  productNameOverrides: Record<string, string>,
  hideProductName: boolean,
  priceCurrency?: string,
  targetPrices?: Map<string, string>,
  showProductViews?: boolean,
  viewProductNames: ReadonlySet<string> = new Set(),
  viewsEmoji = "👁",
  viewsRounding: TelegramMessageTemplateViewsRounding = "NONE",
) {
  const viewsPerPost = channel.viewsPerPost ?? null;
  const overrideId = overrideInviteLinks
    ? inviteLinkOverrides[channel.id]
    : undefined;
  const inviteLink = resolveTemplateInviteLink(channel, overrideId);
  const productSource =
    hideProductName && !source.includes("{{#description}}")
      ? source.replace(/\r?\n(?={{#products}})/, " — ")
      : source;
  let rendered = renderProducts(productSource, channel, {
    excludedProductNames,
    priceRounding,
    productNameOverrides,
    hideProductName,
    priceCurrency,
    targetPrices,
    showProductViews,
    viewProductNames,
    viewsEmoji,
    viewsRounding,
  });
  const conditional = (name: string, value: string | null) => {
    rendered = rendered.replace(
      new RegExp(`{{#${name}}}([\\s\\S]*?){{\\/${name}}}`, "g"),
      value ? "$1" : "",
    );
  };
  conditional("tgstat", channel.tgStatUrl);
  conditional("username", null);
  conditional("description", channel.description);
  conditional("views", viewsPerPost == null ? null : String(viewsPerPost));
  rendered = replaceToken(rendered, "emoji", channel.emojiSource || "📣");
  rendered = replaceToken(rendered, "title", stripTitleEmoji(channel.title));
  rendered = replaceToken(rendered, "description", channel.description || "");
  rendered = replaceToken(rendered, "username", channel.username || "");
  rendered = replaceToken(
    rendered,
    "views",
    viewsPerPost?.toLocaleString() || "",
  );
  rendered = replaceToken(rendered, "tgstat_url", channel.tgStatUrl || "");
  return replaceToken(rendered, "invite_link", inviteLink?.url || "");
}

export function renderTelegramChannelMessageTemplate(
  template: string,
  channels: TelegramMessageTemplateChannelSource[],
  options?: TemplateRenderOptions,
) {
  // Keep saved legacy templates consistent with the current editor defaults.
  template = template.replace(
    /\{\{product_name\}\}\s+—\s+\*\*/g,
    "{{product_name}} - **",
  );
  const priority = new Map(
    (options?.channelOrder || []).map((id, index) => [id, index]),
  );
  const orderedChannels = channels
    .map((channel, index) => ({ channel, index }))
    .sort(
      (left, right) =>
        (priority.get(left.channel.id) ?? channels.length + left.index) -
        (priority.get(right.channel.id) ?? channels.length + right.index),
    )
    .map(({ channel }) => channel);
  const groupLabels = options?.channelGroupLabels || {};
  const groupMode = options?.groupMode ?? "CUSTOM";
  const groupHeaderTemplate =
    options?.channelGroupHeaderTemplate?.trim() ||
    "{{group}} — {{count}} saved channels";
  const networkGroupLabel = (channel: TelegramMessageTemplateChannelSource) =>
    channel.networkGroups[0]?.name || "No network";
  const groupLabelFor = (channel: TelegramMessageTemplateChannelSource) =>
    groupLabels[channel.id]?.trim() ||
    (groupMode === "NETWORK" ? networkGroupLabel(channel) : "");
  const channelGroups = new Map<
    string,
    TelegramMessageTemplateChannelSource[]
  >();
  if (options?.groupChannels) {
    for (const channel of orderedChannels) {
      const label = groupLabelFor(channel);
      channelGroups.set(label, [...(channelGroups.get(label) || []), channel]);
    }
  }
  const displayedChannels = options?.groupChannels
    ? [...channelGroups.values()].flat()
    : orderedChannels;
  const firstInGroup = new Set(
    [...channelGroups.values()]
      .filter((items) => items.length && groupLabelFor(items[0]))
      .map((items) => items[0].id),
  );
  const priceMode = readTelegramChannelMessageTemplatePriceMode(template);
  const targetTotal = Number(options?.targetTotal);
  const bundleDiscount = Math.min(
    100,
    Math.max(0, options?.bundleDiscountPercent ?? 10),
  );
  const excludedProductNames = new Set(
    (options?.excludedProductNames || []).map((name) =>
      name.trim().toLocaleLowerCase(),
    ),
  );
  const priceRows = displayedChannels.flatMap((channel) =>
    channel.products
      .filter(
        (product) =>
          !excludedProductNames.has(product.name.toLocaleLowerCase()),
      )
      .map((product) => ({
        channel,
        product,
        amount: Number(
          priceMode === "INTERNAL_CPM" ? product.internalPrice : product.price,
        ),
      })),
  );
  const sourceTotal = priceRows.reduce(
    (total, row) => total + (Number.isFinite(row.amount) ? row.amount : 0),
    0,
  );
  const targetPrices = new Map<string, string>();
  // The entered package total is what the client pays after the package
  // discount. The individual prices must therefore add up to its
  // pre-discount equivalent, otherwise the offer promises a wrong total.
  const targetPriceBeforeDiscount = options?.bundleOfferEnabled
    ? targetTotal / (1 - bundleDiscount / 100)
    : targetTotal;
  if (
    Number.isFinite(targetPriceBeforeDiscount) &&
    targetPriceBeforeDiscount > 0 &&
    sourceTotal > 0
  ) {
    let remaining = targetPriceBeforeDiscount;
    priceRows.forEach((row, index) => {
      const value =
        index === priceRows.length - 1
          ? remaining
          : Math.round(
              ((targetPriceBeforeDiscount * row.amount) / sourceTotal) * 100,
            ) / 100;
      remaining = Math.round((remaining - value) * 100) / 100;
      targetPrices.set(
        `${row.channel.id}\u0000${row.product.name}`,
        String(value),
      );
    });
  }
  const overrides = options?.inviteLinkOverrides || {};
  const priceRounding = options?.priceRounding || "NONE";
  const productNameOverrides = options?.productNameOverrides || {};
  const showProductViews =
    options?.showProductViews ??
    (template.includes("{{product_expected_views}}") ||
      template.includes("{{views}}"));
  const viewProductNames = new Set(
    options?.viewProductNames ??
      displayedChannels.flatMap((channel) =>
        channel.products.map((product) => product.name),
      ),
  );
  const visibleProductNames = new Set(
    displayedChannels.flatMap((channel) =>
      channel.products
        .filter(
          (product) =>
            (!excludedProductNames.has(product.name.toLocaleLowerCase()) &&
              (Boolean(product.price) || priceMode === "INTERNAL_CPM")) ||
            (showProductViews &&
              viewProductNames.has(product.name) &&
              channel.viewsPerPost != null),
        )
        .map((product) => product.name),
    ),
  );
  // A price-only single format has historically been rendered beside the
  // channel title. Views need their format label so independently selected
  // rows remain understandable.
  const hideProductName = visibleProductNames.size === 1 && !showProductViews;
  const renderedChannels = template.replace(
    /{{#channels}}([\s\S]*?){{\/channels}}/g,
    (_match, rawBody: string) => {
      const body = rawBody.replace(/^\r?\n/, "");
      return displayedChannels
        .map((channel, index) => {
          const groupLabel = groupLabelFor(channel);
          const groupCount = groupLabel
            ? channelGroups.get(groupLabel)?.length || 1
            : 0;
          const groupHeader =
            options?.groupChannels && groupLabel && firstInGroup.has(channel.id)
              ? `${channel.networkGroups[0]?.emojiSource || "📂"} ${groupHeaderTemplate.replaceAll("{{group}}", groupLabel).replaceAll("{{count}}", String(groupCount))}\n`
              : "";
          const rendered =
            groupHeader +
            renderChannel(
              body,
              channel,
              overrides,
              Boolean(options?.overrideInviteLinks),
              excludedProductNames,
              priceRounding,
              productNameOverrides,
              hideProductName,
              options?.priceCurrency,
              targetPrices,
              showProductViews,
              viewProductNames,
              options?.viewsEmoji || "👁",
              options?.viewsRounding || "NONE",
            );
          if (index === displayedChannels.length - 1) return rendered.trimEnd();
          return hideProductName
            ? rendered.replace(/(?:\r?\n){2,}$/, "\n")
            : rendered;
        })
        .join("");
    },
  );
  const showViews =
    options?.showTotalViews ??
    (template.includes("{{product_expected_views}}") ||
      template.includes("{{views}}"));
  const totalViewsByFormat = new Map<string, number>();
  for (const channel of displayedChannels) {
    if (channel.viewsPerPost == null) continue;
    for (const product of channel.products) {
      if (!viewProductNames.has(product.name) || product.expectedViews == null)
        continue;
      totalViewsByFormat.set(
        product.name,
        (totalViewsByFormat.get(product.name) || 0) + product.expectedViews,
      );
    }
  }
  const totalViewsRows = [...totalViewsByFormat].map(
    ([name, total]) =>
      `${productNameOverrides[name] || name} — ${roundViews(
        total,
        options?.viewsRounding || "NONE",
      ).toLocaleString()}`,
  );
  const renderedMessage =
    showViews && totalViewsRows.length
      ? `${renderedChannels.trimEnd()}\n\n${options?.viewsEmoji || "👁"} ${options?.totalViewsLabel?.trim() || "Total views"}:\n${totalViewsRows.join("\n")}`
      : renderedChannels;
  const rawTotalSubscribers = channels.reduce(
    (total, channel) => total + (channel.subscribersCount || 0),
    0,
  );
  const totalSubscribers = Math.floor(rawTotalSubscribers / 100) * 100;
  const replaceAudienceToken = (value: string) =>
    value.replaceAll(
      "{{total_subscribers}}",
      totalSubscribers.toLocaleString("uk-UA"),
    );
  const messageBeforeBundle = [
    options?.introText,
    options?.audienceSummaryTemplate,
    renderedMessage,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .map(replaceAudienceToken)
    .join("");
  const appendOutro = (value: string) =>
    [value, options?.outroText]
      .filter((item): item is string => Boolean(item?.trim()))
      .map(replaceAudienceToken)
      .join("");
  if (!options?.bundleOfferEnabled) return appendOutro(messageBeforeBundle);
  const discount = bundleDiscount;
  const grouped = new Map<
    string,
    { name: string; currency: string; total: number; channelIds: Set<string> }
  >();
  for (const channel of channels) {
    for (const product of channel.products) {
      const selectedPrice =
        priceMode === "INTERNAL_CPM" ? product.internalPrice : product.price;
      if (
        !selectedPrice ||
        excludedProductNames.has(product.name.toLocaleLowerCase())
      )
        continue;
      const amount = Number(selectedPrice);
      if (!Number.isFinite(amount)) continue;
      const key = `${product.name}\u0000${product.currency}`;
      const row = grouped.get(key) || {
        name: product.name,
        currency: product.currency,
        total: 0,
        channelIds: new Set<string>(),
      };
      row.total += Number(
        targetPrices.get(`${channel.id}\u0000${product.name}`) || amount,
      );
      row.channelIds.add(channel.id);
      grouped.set(key, row);
    }
  }
  const bundleItems = [...grouped.values()]
    .filter((row) => row.channelIds.size === channels.length)
    .map((row) => {
      const override = Number(options.bundleBasePriceOverrides?.[row.name]);
      const base =
        Math.round(
          (Number.isFinite(override) && override > 0 ? override : row.total) *
            100,
        ) / 100;
      const original = roundPrice(String(base), priceRounding);
      const discounted = roundPrice(
        String(Math.round(base * (1 - discount / 100) * 100) / 100),
        priceRounding,
      );
      const name = productNameOverrides[row.name] || row.name;
      return {
        format: name,
        currency: row.currency,
        original,
        price: discounted,
        row: `• ${name} у всіх каналах: ~~${original} ${row.currency}~~ → **${discounted} ${row.currency}**`,
      };
    });
  if (!bundleItems.length) return appendOutro(messageBeforeBundle);
  const bundleTemplate = options?.bundleOfferTemplate?.trim()
    ? options.bundleOfferTemplate
    : "\n\n🔥 При розміщенні одразу у всіх {{channel_count}} каналах — знижка {{discount_percent}}%:\n{{bundle_rows}}";
  const replaceBundleToken = (source: string, name: string, value: string) =>
    replaceToken(source, name, value);
  const bundleTokens: Array<[string, string]> = [
    ["bundle_rows", bundleItems.map((item) => item.row).join("\n")],
    ["format", bundleItems.map((item) => item.format).join(", ")],
    ["price", bundleItems.map((item) => item.price).join(", ")],
    ["original_price", bundleItems.map((item) => item.original).join(", ")],
    [
      "currency",
      [...new Set(bundleItems.map((item) => item.currency))].join(", "),
    ],
    ["channel_count", String(channels.length)],
    ["discount_percent", String(discount)],
  ];
  const renderedBundle = bundleTokens.reduce(
    (value, [name, replacement]) =>
      replaceBundleToken(value, name, replacement),
    bundleTemplate,
  );
  return appendOutro(`${messageBeforeBundle}${renderedBundle}`);
}
