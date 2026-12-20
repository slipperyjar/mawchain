// @ts-check
/**
 * Local ESLint rules for the Degen monorepo (P07 §5, 03 §2, §10):
 * - `degen/no-raw-color`     — no raw hex / rgb() / hsl() colours in TS/JS outside the token files;
 * - `degen/no-emoji-in-jsx`  — no emoji literals in JSX text or JSX string values;
 * - `degen/css-no-raw-color` — the same colour ban for CSS (needs the @eslint/css language).
 *
 * Colours come from `@degen/ui` tokens (CSS variables or `tokens.ts`), never from literals.
 */

/** Hex colour after a CSS-like boundary: `#0a0b08`, `bg-[#fff]`, `1px solid #000`. */
const HEX_IN_TEXT = /(?:^|[\s:(,[='"])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})(?![0-9a-z_-])/i;
const COLOR_FN_IN_TEXT = /(?:^|[^a-z-])(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab)\(/i;
const COLOR_FN_NAME = /^(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab)$/i;
const HEX_VALUE = /^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** Emoji shown as emoji by default, or text pictographs forced to emoji with VS16, or keycaps. */
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}️|[#*0-9]️?⃣/u;
/** JSX attributes whose `#…` values are fragment links or ids, not colours. */
const LINK_ATTRS = new Set([
  'href',
  'to',
  'id',
  'htmlFor',
  'xlinkHref',
  'aria-controls',
  'aria-describedby',
  'aria-labelledby',
]);

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').Node} node
 */
function insideLinkAttr(context, node) {
  const ancestors = context.sourceCode.getAncestors(node);
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const a = /** @type {{ type: string; name?: { name?: unknown } }} */ (
      /** @type {unknown} */ (ancestors[i])
    );
    if (a.type === 'JSXAttribute')
      return typeof a.name?.name === 'string' && LINK_ATTRS.has(a.name.name);
    if (
      a.type.startsWith('JSX') === false &&
      a.type !== 'TemplateLiteral' &&
      a.type !== 'ConditionalExpression' &&
      a.type !== 'LogicalExpression'
    ) {
      return false;
    }
  }
  return false;
}

/**
 * @param {import('eslint').Rule.RuleContext} context
 * @param {import('estree').Node} node
 */
function insideJsx(context, node) {
  return context.sourceCode
    .getAncestors(node)
    .some((a) => /** @type {{ type: string }} */ (a).type.startsWith('JSX'));
}

/** @type {import('eslint').Rule.RuleModule} */
const noRawColor = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow raw colour literals outside design tokens (03 §2)' },
    schema: [],
    messages: {
      raw: 'Raw colour "{{value}}": use a @degen/ui token (CSS variable, Tailwind token class or tokens.ts).',
    },
  },
  create(context) {
    /**
     * @param {import('estree').Node} node
     * @param {string} text
     */
    const check = (node, text) => {
      const hex = HEX_IN_TEXT.exec(text);
      const fn = COLOR_FN_IN_TEXT.exec(text);
      const hit = hex ?? fn;
      if (!hit) return;
      if (hex && !fn && insideLinkAttr(context, node)) return;
      context.report({
        node,
        messageId: 'raw',
        data: { value: hit[0].trim().replace(/^[:(,[='"]/, '') },
      });
    };
    return {
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
      /** @param {import('estree').Node & { value: string }} node */
      JSXText(node) {
        check(node, node.value);
      },
    };
  },
};

/** @type {import('eslint').Rule.RuleModule} */
const noEmojiInJsx = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow emoji in JSX text and JSX strings (03 §10)' },
    schema: [],
    messages: {
      emoji: 'Emoji in UI text: use an insignia or a lucide icon from @degen/ui instead (03 §10).',
    },
  },
  create(context) {
    /**
     * @param {import('estree').Node} node
     * @param {string} text
     */
    const check = (node, text) => {
      if (EMOJI.test(text)) context.report({ node, messageId: 'emoji' });
    };
    return {
      /** @param {import('estree').Node & { value: string }} node */
      JSXText(node) {
        check(node, node.value);
      },
      Literal(node) {
        if (typeof node.value === 'string' && insideJsx(context, node)) check(node, node.value);
      },
      TemplateElement(node) {
        if (insideJsx(context, node)) check(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};

/**
 * CSS: hex colours, colour functions and raw custom-property values.
 * @type {{ meta: object; create: (context: any) => Record<string, (node: any) => void> }}
 */
const cssNoRawColor = {
  meta: {
    type: 'problem',
    languages: ['css/css'],
    docs: { description: 'Disallow raw colours in CSS outside packages/ui/src/styles/tokens.css' },
    schema: [],
    messages: {
      raw: 'Raw colour "{{value}}": use a token variable from @degen/ui (var(--…)).',
    },
  },
  create(context) {
    /** @param {any} node @param {string} value */
    const report = (node, value) =>
      context.report({ loc: node.loc, messageId: 'raw', data: { value } });
    return {
      Hash(node) {
        if (HEX_VALUE.test(node.value)) report(node, `#${node.value}`);
      },
      Function(node) {
        if (COLOR_FN_NAME.test(node.name)) report(node, `${node.name}()`);
      },
      // custom property values are kept as raw text by the parser
      Raw(node) {
        const hit = HEX_IN_TEXT.exec(node.value) ?? COLOR_FN_IN_TEXT.exec(node.value);
        if (hit) report(node, hit[0].trim());
      },
    };
  },
};

const plugin = {
  meta: { name: 'eslint-plugin-degen', version: '0.1.0' },
  rules: {
    'no-raw-color': noRawColor,
    'no-emoji-in-jsx': noEmojiInJsx,
    'css-no-raw-color': cssNoRawColor,
  },
};

export default plugin;
