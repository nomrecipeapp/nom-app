// Import a recipe from a website link. Used by Add Recipe and onboarding.
// Asks the AI importer and Spoonacular at the same time, trusts the AI first
// (Spoonacular sometimes grabs the wrong recipe on busy pages), and throws
// out anything that looks like an error page (sites like NYT block servers).
// In the iPhone app, if a site blocks our server, the phone reads the page instead.
import { apiPost } from './api'
import { countSteps, missingStepsReason } from './recipeCheck'
import { readPageOnPhone } from './phoneFetch'

function formatMinutes(mins) {
  const h = Math.floor(mins / 60), m = mins % 60
  if (!h) return `${m} min`
  return m ? `${h} hr ${m} min` : `${h} hr`
}

const ERROR_TITLE = /page not found|not found|\b404\b|access denied|forbidden|are you a robot|just a moment|attention required|something went wrong|^error\b/i

function lineCount(text) {
  return (text || '').split('\n').filter(l => l.trim()).length
}

// A real recipe has a real title and at least a couple of ingredients
function usable(title, ingredients) {
  return !!title && !ERROR_TITLE.test(title) && lineCount(ingredients) >= 2
}

function isGenericImage(src) {
  return !!src && /defaultOg|default-og|placeholder|nytimes\.com\/assets/.test(src)
}

function siteName(url) {
  try { return new URL(url).hostname.replace('www.', '') } catch { return 'this site' }
}

const SITE_NAMES = {
  'cooking.nytimes.com': 'NYT Cooking',
  'nytimes.com': 'The New York Times',
  'foodnetwork.com': 'Food Network',
}

export function friendlySiteName(url) {
  const host = siteName(url)
  return SITE_NAMES[host] || host
}

// Returns { recipe, check } on success, or { error, blocked, site } with a message to show the user
// `hint` is the suggestion added after "We couldn't read this recipe"
export async function importRecipeFromUrl(url, hint = 'Try a screenshot with From photo instead.') {
  let blocked = false
  let limitMessage = null
  let phonePage = null
  const aiPromise = (async () => {
    const ask = body => apiPost('/api/extract-recipe-url', body).then(r => r.json())
    let d = await ask({ url })
    // Only if the site turned our server away: in the iPhone app, the user's
    // phone reads the page and we try again with its copy (null on the website)
    if (d?.blocked) {
      phonePage = await readPageOnPhone(url)
      if (phonePage) d = await ask({ url, page: { text: phonePage.text, sourceSteps: phonePage.sourceSteps } })
    }
    if (d?.blocked) blocked = true
    if (d?.limitReached) limitMessage = d
    return d && !d.error ? d : null
  })().catch(() => null)

  const spoonPromise = apiPost('/api/spoonacular-extract', { url })
    .then(async r => ({ status: r.status, data: await r.json() }))
    .catch(() => ({ status: 0, data: {} }))

  const [ai, spoonRes] = await Promise.all([aiPromise, spoonPromise])
  const data = spoonRes.data || {}

  if (spoonRes.status === 401) {
    return { error: data.message || 'Please sign in again to import recipes.' }
  }

  // Spoonacular's version
  const spoonIngredients = data.extendedIngredients
    ? data.extendedIngredients.map(i => i.original).join('\n')
    : ''
  const groups = (data.analyzedInstructions || []).filter(g => g.steps?.length)
  const spoonInstructions = groups.length
    ? groups.map(g => [
        ...(groups.length > 1 && g.name ? [`${g.name.trim().replace(/:$/, '')}:`] : []),
        ...g.steps.map((s, i) => `${i + 1}. ${s.step}`),
      ].join('\n')).join('\n')
    : data.instructions || ''

  const aiOk = !!ai && usable(ai.title, ai.ingredients)
  const spoonOk = data.code !== 402 && usable(data.title, spoonIngredients)

  if (!aiOk && !spoonOk) {
    if (limitMessage) return { limitReached: true, limit: limitMessage.limit, error: limitMessage.message }
    if (data.code === 402) {
      return { error: 'Daily import limit reached. Try again tomorrow or add manually.' }
    }
    const site = friendlySiteName(url)
    return blocked
      ? { error: `${site} doesn't let apps read their recipes yet. ${hint}`, blocked: true, site }
      : { error: `We couldn't find a recipe on this page. ${hint}`, site }
  }

  const title = aiOk ? ai.title : data.title
  const ingredients = aiOk ? ai.ingredients : spoonIngredients
  // Steps: the AI's first, unless Spoonacular clearly found more of them
  // (the AI's answer can come back short on very long recipes)
  let instructions = (aiOk && ai.instructions) ? ai.instructions : (spoonOk ? spoonInstructions : '')
  const sourceSteps = (aiOk && ai.source_steps) || 0
  if (aiOk && spoonOk && spoonInstructions) {
    const aiSteps = countSteps(ai.instructions)
    const spoonSteps = countSteps(spoonInstructions)
    const aiShort = sourceSteps ? aiSteps < sourceSteps - 1 : !!missingStepsReason(ai)
    if (aiShort && spoonSteps > aiSteps) instructions = spoonInstructions
  }

  let cookTime = aiOk ? (ai.cook_time || '') : ''
  let prepTime = aiOk ? (ai.prep_time || '') : ''
  if (spoonOk && !cookTime && data.readyInMinutes) cookTime = formatMinutes(data.readyInMinutes)
  if (spoonOk && !prepTime && data.preparationMinutes > 0) prepTime = formatMinutes(data.preparationMinutes)

  // Image: Spoonacular's if it found the same page, then the photo the phone saw, then the page's share image
  let imageUrl = (spoonOk && data.image && !isGenericImage(data.image)) ? data.image : null
  if (!imageUrl && phonePage?.image && !isGenericImage(phonePage.image)) imageUrl = phonePage.image
  if (!imageUrl) {
    try {
      const ogRes = await apiPost('/api/fetch-og-image', { url })
      const og = await ogRes.json()
      imageUrl = (og.image_url && !isGenericImage(og.image_url)) ? og.image_url : null
    } catch { /* no image is fine */ }
  }

  return {
    recipe: {
      title,
      source_url: url,
      source_name: (aiOk && ai.source_name) || (spoonOk && data.sourceName) || siteName(url),
      image_url: imageUrl,
      cook_time: cookTime,
      prep_time: prepTime,
      difficulty: (aiOk && ai.difficulty) || '',
      ingredients,
      instructions,
    },
    // For the "might be missing some steps" check on Review & Save (not saved)
    check: { sourceSteps, sourceIncomplete: !!(aiOk && ai.incomplete) },
  }
}
