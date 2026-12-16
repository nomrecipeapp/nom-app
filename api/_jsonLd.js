// Most recipe sites hide a clean, machine-readable copy of the recipe in the page
// (schema.org "Recipe" inside <script type="application/ld+json">). Finding it means
// the AI reads just the recipe instead of a wall of menus and ads.
// Files starting with "_" are not deployed as routes by Vercel.

function isRecipe(node) {
  const t = node && node['@type']
  return t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'))
}

function findRecipe(node) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipe(n)
      if (r) return r
    }
    return null
  }
  if (isRecipe(node)) return node
  if (node['@graph']) return findRecipe(node['@graph'])
  if (node.mainEntity) return findRecipe(node.mainEntity)
  return null
}

// The page's full recipe data (every field), or null if the page has none.
// Used by bulk import, which turns it into a recipe without the AI.
export function findJsonLdRecipeNode(html) {
  const blocks = html.match(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || []
  for (const block of blocks) {
    const json = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '').trim()
    let parsed
    try { parsed = JSON.parse(json) } catch { continue }
    const r = findRecipe(parsed)
    if (r && (r.recipeIngredient || r.ingredients)) return r
  }
  return null
}

// Returns a trimmed recipe object, or null if the page has none
export function extractJsonLdRecipe(html) {
  const r = findJsonLdRecipeNode(html)
  if (!r) return null
  return {
    name: r.name,
    description: r.description,
    author: r.author,
    recipeYield: r.recipeYield,
    prepTime: r.prepTime,
    cookTime: r.cookTime,
    totalTime: r.totalTime,
    recipeIngredient: r.recipeIngredient || r.ingredients,
    recipeInstructions: r.recipeInstructions,
  }
}

// How many steps the page's recipe data lists (HowToStep, HowToSection or plain
// strings). Returns 0 when we can't tell, so callers can skip the comparison.
export function countSourceSteps(instructions) {
  if (!instructions) return 0
  if (typeof instructions === 'string') {
    const lines = instructions.split(/\n+/).map(l => l.trim()).filter(Boolean)
    return lines.length > 1 ? lines.length : 0
  }
  if (Array.isArray(instructions)) {
    return instructions.reduce((n, item) => {
      if (typeof item === 'string') return n + (item.trim() ? 1 : 0)
      if (item && item.itemListElement) return n + countSourceSteps([].concat(item.itemListElement))
      if (item && (item.text || item.name)) return n + 1
      return n
    }, 0)
  }
  if (instructions.itemListElement) return countSourceSteps([].concat(instructions.itemListElement))
  return 0
}

// Recipe plugins most food blogs use. On long pages the card can sit past our
// text cap, so we start reading from the card when we can find one.
const RECIPE_CARD = /<[^>]+class=["'][^"']*(wprm-recipe-container|tasty-recipes|mv-create-card|recipe-card|easyrecipe|zlrecipe)/i

export function recipeCardStart(html) {
  const m = html.match(RECIPE_CARD)
  return m ? m.index : -1
}

// The page's <title>, for the server logs
export function pageTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 120) : ''
}

// True when a page is a "go away" page instead of the real thing
// (NYT and Food Network do this to servers)
export function looksBlocked(status, html) {
  return [401, 403, 429].includes(status) || /access denied|are you a robot|just a moment/i.test(pageTitle(html || ''))
}

function toText(h) {
  return h
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// What the AI importer reads from a page: the site's clean recipe data if it
// has some, otherwise the page text (starting from the recipe card on long pages).
// Shared by the server and the iPhone app, so both read pages the same way.
export function importTextFromHtml(html) {
  const recipeData = extractJsonLdRecipe(html)
  if (recipeData) {
    return {
      recipeData,
      sourceSteps: countSourceSteps(recipeData.recipeInstructions),
      text: `Structured recipe data from the page (times may be written like PT1H30M, meaning 1 hr 30 min):\n${JSON.stringify(recipeData)}`.slice(0, 60000),
    }
  }
  let text = toText(html)
  const cardAt = recipeCardStart(html)
  if (text.length > 60000 && cardAt > 0) text = toText(html.slice(cardAt))
  return { recipeData: null, sourceSteps: 0, text: text.slice(0, 60000) }
}

// The page's share photo (og:image), or the recipe data's photo
export function pageImage(html) {
  const m = html.match(/<meta[^>]+property=["']og:image["'][^>]*>/i)
  const c = m && m[0].match(/content=["']([^"']+)["']/i)
  if (c) return c[1].replace(/&amp;/g, '&')
  const img = findJsonLdRecipeNode(html)?.image
  const first = Array.isArray(img) ? img[0] : img
  const src = typeof first === 'string' ? first : first?.url
  return src || null
}
