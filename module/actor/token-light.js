/**
 * Actor Token Light Emission — foundry-system-index.csv "Actor Token Light
 * Emission".
 *
 * An actor emits light into the scene because of something it is carrying or
 * suffering. Filed 2026-09-13 (Matt) off Lumenrot: "a neat feature would be to
 * enforce the green glow on the character's token."
 *
 * ── SCOPE, RULED 2026-09-20 (Matt) ─────────────────────────────────────────
 *
 * BODY-GLOW ONLY. Three carriers, all states the actor already holds:
 *
 *   Mutations / Bioluminescence  "Your flesh produces a faint glow. You always
 *                                have a light source. DIS to hide at night."
 *   Diseases  / Lumenrot         "Victims glow in the dark, and their flesh can
 *                                be used as a light source."
 *   Elixirs   / Lumensoup        "Drinker's flesh glows. They can be used as a
 *                                light source underground but cannot hide.
 *                                Lasts 8 Exploration Turns."
 *
 * CARRIED ITEMS ARE OUT: the Luminous weapon/armour quality ("Can be used as
 * light source"), the Illuminating Helm on the NPC Careers table ("creates
 * light") and Glow Mice ("if captured in a bottle or net, they make a passable
 * light source") all pass the row's test and were all deliberately left for
 * later — they need an equipped/carried read this row does not have, and Glow
 * Mice need a jar that is not an Item.
 *
 * LUMENWOOD IS OUT for a different reason: its light is inseparable from
 * "their phosphorescence lasts twelve hours after the limb is cut", which is
 * Light Source Duration, and that row stays DECLINED (Matt, 2026-09-20).
 *
 * NO INTERACTION WITH DARKNESS, RULED 2026-09-20 (Matt). This row puts light
 * on the map and enforces nothing. The "in darkness" condition that
 * time/darkness.js owns stays party-wide and stays a Referee's toggle, per his
 * 2026-09-13 ruling that it is "assumed to apply to the party" — a glowing PC
 * does not clear it, exactly as the torch someone lights does not. Coupling
 * the two would unlock the Search button because a character caught a disease.
 *
 * ── THE BESTIARY EMITS NOTHING ─────────────────────────────────────────────
 *
 * MEASURED 2026-09-20: zero matches for glow/luminous/phosphorescent across
 * all 155 creatures in bestiary-data.js. Every light rule in the book is
 * PC-facing, so nothing here reads a creature roster and nothing in Phase 8's
 * bestiary wiring is waiting on it.
 *
 * ── RADII ARE A DESIGN CHOICE, AND THE BOOK DOES NOT STATE THEM ────────────
 *
 * ASSUMPTION, flagged rather than buried: the book gives no radius for any of
 * the three. Its only relative statement is about Lumenwood, which is out of
 * scope ("softer and dimmer than a blazing torch but adequate for navigating
 * darkened places"). What the book DOES distinguish is a "faint glow" from
 * "a light source", so the tier each carrier gets is the book's word and only
 * the numbers behind it are invented. TIERS is the one place to tune them.
 *
 * Radii are held in GRID SQUARES and multiplied by the scene's own
 * `grid.distance` at write time. A radius in raw distance units would be
 * wrong on every scene that is not on a five-foot grid, and the failure would
 * be invisible — a light that looks right in the test scene and floods the
 * next one.
 *
 * ── WHY THIS ONE IS WRITTEN, WHEN ALMOST NOTHING ELSE IS ───────────────────
 *
 * stateful-effect.js's header explains why AV and abilities are CONTRIBUTED to
 * a derived-data computation rather than written: reversal that survives other
 * effects landing mid-duration. Token light cannot follow it. Light is a field
 * on a TokenDocument, not on the Actor, and no render pass recomputes it — so
 * there is nothing to contribute to and the write is unavoidable.
 *
 * What makes it safe is that nothing else in this system writes token light
 * (MEASURED 2026-09-13 and still true: prototypeToken is touched in
 * bestiary-build.js to set art, in bifurcation.js and vehicle-build.js to set
 * name/disposition/link, and nowhere else). So there is no read-modify-write
 * race of the kind that made max HP an exception, and the reversal is exact:
 * whatever the token had before the first glow is stashed and put back.
 *
 * A REFEREE'S OWN LIGHT IS NOT DESTROYED. The stash is what guarantees it. A
 * token already carrying a lantern the Referee set by hand gets the glow while
 * the glow lasts and its lantern back afterwards, because the lantern was
 * saved before the first overwrite and restored on the last removal. That is
 * the "nothing lights up a token that should not" half of the row's DONE WHEN,
 * read in both directions.
 *
 * ── ONE WRITER ─────────────────────────────────────────────────────────────
 *
 * Only the active GM writes. Matt's world runs two GM clients during a test
 * pass (his own Gamemaster session plus claudeGM), and an unguarded handler
 * would have both write the same value — harmless in effect, but it doubles
 * every update and makes the log unreadable while testing. `activeGM` is
 * Foundry's own single-nominee for exactly this.
 */

import { MUTATION_TABLE } from "./mutation-data.js";
import { activeDeltas } from "../time/stateful-effect.js";
import { emittedLightOf } from "../item/weapon-tags.js";
import { isSuppressed } from "../item/suppression.js";

const SCOPE = "vaarn";

/** Flag naming the carrier whose light this token is currently showing. */
const OWNED_FLAG = "tokenLightFrom";

/** Flag holding the light the token had before the first glow overwrote it. */
const RESTORE_FLAG = "tokenLightBefore";

/**
 * The two brightnesses the book distinguishes, in GRID SQUARES.
 *
 * `faint` is "a faint glow" — enough to see the character by and not enough to
 * navigate by. `source` is "can be used as a light source", the book's own
 * phrase for the other two carriers.
 */
export const TIERS = {
  faint:  { dim: 2, bright: 0, rank: 1 },
  source: { dim: 4, bright: 2, rank: 2 },
};

/** Used when a carrier states a glow but no colour. */
const DEFAULT_COLOR = "#cfe0ff";

/** Grid distance assumed for the prototype token, which belongs to no scene. */
const NOMINAL_GRID_DISTANCE = 5;

/**
 * Every light a carrier could declare, keyed by the name an owned Item would
 * carry. Built once from the rosters rather than scanned per call, because
 * this runs on every item change on every actor.
 *
 * MATCHED BY NAME AND FOUNDRY TYPE, the way FORGETTABLE_EFFECTS already
 * matches. Not by a flag written at creation time: a flag would be correct
 * only for documents created after this shipped, and backfilling existing
 * world documents is forbidden. A name match works on the mutation a
 * character rolled a month ago.
 */
function carrierIndex()
{
  const out = new Map();

  // Mutations shed light through their sentences since Mutations and Ancestry
  // Rules chunk 2b (2026-10-05) - Bioluminescence's emit-light, read with every
  // Item's by emittedLightOf below.

  // Afflictions too since Effect Engine: Wounds and Afflictions chunk 3
  // (2026-10-06) - Lumenrot's emit-light, in the colour its sentence names.

  return out;
}

let CARRIERS = null;

function carriers()
{
  if (!CARRIERS) CARRIERS = carrierIndex();
  return CARRIERS;
}

/** A light spec with a tier this file knows, or null. */
function usable(spec)
{
  if (!spec) return null;
  const tier = TIERS[spec.tier];
  if (!tier) return null;
  return { tier: spec.tier, color: spec.color ?? DEFAULT_COLOR, source: spec.source ?? null };
}

/**
 * The light this actor emits right now, or null.
 *
 * Three sources, and the brightest wins. A character with Bioluminescence who
 * then drinks Lumensoup glows as a light source rather than as both, because
 * "brightest wins" is the only answer that does not need the book to rule on
 * stacking light — which it never does.
 */
export function emittedLight(actor)
{
  if (!actor) return null;

  const found = [];

  // Durational: the elixir's light rides its board entry, so it ends when the
  // entry does and needs nothing of its own to expire it.
  for (const spec of activeDeltas(actor).light ?? [])
  {
    const ok = usable(spec);
    if (ok) found.push(ok);
  }

  // Permanent: a mutation or an affliction the actor owns as an Item.
  const index = carriers();
  for (const item of actor.items ?? [])
  {
    const ok = usable(index.get(`${item.type} ${item.name}`));
    if (ok) found.push(ok);
  }

  // A held weapon that sheds light - Luminous (Effect Engine: Weapon Tags
  // chunk 5b, 2026-10-05), read from its sentences, in its own colour.
  for (const item of actor.items ?? [])
  {
    // Any Item since GM Effect Builder chunk 1 (2026-10-05): a weapon's light
    // from its tags, anything else's from what a GM wrote on it.
    if (isSuppressed(item)) continue;
    const spec = emittedLightOf(item);
    const ok = usable(spec ? { ...spec, color: spec.color ?? undefined } : null);
    if (ok) found.push(ok);
  }

  if (!found.length) return null;

  return found.reduce((best, cur) =>
    TIERS[cur.tier].rank > TIERS[best.tier].rank ? cur : best);
}

/** The Foundry light payload for an emitted light on a given grid. */
function lightData(emitted, gridDistance)
{
  const tier = TIERS[emitted.tier];
  const scale = Number(gridDistance) > 0 ? Number(gridDistance) : NOMINAL_GRID_DISTANCE;
  return {
    dim: tier.dim * scale,
    bright: tier.bright * scale,
    color: emitted.color,
    alpha: 0.4,
  };
}

/**
 * The fields this row owns, blanked. Used when restoring a token that had no
 * light of its own — writing `{}` would leave the glow in place, because a
 * Foundry update merges.
 */
function noLight()
{
  return { dim: 0, bright: 0, color: null, alpha: 0.5 };
}

/**
 * A light's colour as "#rrggbb", or null. On Foundry 12 and later a token's
 * light.color is a Color object, which a flag cannot hold: Foundry copies it into an
 * empty {} before saving, and the lantern came back with no colour (found on 14.371,
 * Group 677). Its string form is the hex colour; on Foundry 11 it is already a string.
 */
function colorOf(c)
{
  return c ? String(c) : null;
}

/** The subset of a token's light worth stashing and putting back. */
function stashable(light)
{
  return {
    dim: light?.dim ?? 0,
    bright: light?.bright ?? 0,
    color: colorOf(light?.color),
    alpha: light?.alpha ?? 0.5,
  };
}

function sameLight(a, b)
{
  return Number(a?.dim ?? 0) === Number(b?.dim ?? 0)
      && Number(a?.bright ?? 0) === Number(b?.bright ?? 0)
      && colorOf(a?.color) === colorOf(b?.color);
}

/**
 * Bring one token document's light into line with what its actor emits.
 *
 * Returns nothing and writes at most once. The comparison is what keeps this
 * quiet: the handlers below fire on every item change on every actor, and a
 * character who is not glowing and never was must produce no update at all.
 */
async function syncOne(doc, emitted, gridDistance)
{
  const owned = doc.getFlag(SCOPE, OWNED_FLAG) ?? null;
  const desired = emitted ? lightData(emitted, gridDistance) : null;

  if (desired)
  {
    const patch = { light: desired };

    // First glow on this token: remember what it had, so a Referee's own
    // lantern comes back when the glow ends.
    if (!owned) patch[`flags.${SCOPE}.${RESTORE_FLAG}`] = stashable(doc.light);
    patch[`flags.${SCOPE}.${OWNED_FLAG}`] = emitted.source ?? emitted.tier;

    if (owned && sameLight(doc.light, desired)
        && doc.getFlag(SCOPE, OWNED_FLAG) === (emitted.source ?? emitted.tier))
      return;

    await doc.update(patch);
    return;
  }

  // Not glowing. Only undo a glow this row put there.
  if (!owned) return;

  const before = doc.getFlag(SCOPE, RESTORE_FLAG);
  await doc.update({
    light: before ? stashable(before) : noLight(),
    [`flags.${SCOPE}.-=${OWNED_FLAG}`]: null,
    [`flags.${SCOPE}.-=${RESTORE_FLAG}`]: null,
  });
}

/**
 * Bring every token of one actor, and its prototype, into line.
 *
 * The prototype is updated as well as the placed tokens because a linked
 * actor's prototype is what the NEXT token is stamped from — without it, a
 * glowing character dragged onto a second scene arrives dark.
 */
export async function syncTokenLight(actor)
{
  if (!actor) return;
  if (game?.users?.activeGM !== game?.user) return;

  const emitted = emittedLight(actor);

  // An unlinked token carries its own synthetic actor. That token is the only
  // one this actor has, and it has no prototype to keep in step.
  if (actor.isToken)
  {
    const doc = actor.token;
    if (doc) await syncOne(doc, emitted, doc.parent?.grid?.distance);
    return;
  }

  for (const scene of game?.scenes ?? [])
    for (const doc of scene.tokens ?? [])
      if (doc.actorId === actor.id && doc.actorLink)
        await syncOne(doc, emitted, scene.grid?.distance);

  const proto = actor.prototypeToken;
  if (!proto) return;

  const owned = proto.flags?.[SCOPE]?.[OWNED_FLAG] ?? null;
  const desired = emitted ? lightData(emitted, NOMINAL_GRID_DISTANCE) : null;

  if (desired)
  {
    const update = { prototypeToken: { light: desired } };
    if (!owned)
      update.prototypeToken[`flags.${SCOPE}.${RESTORE_FLAG}`] = stashable(proto.light);
    update.prototypeToken[`flags.${SCOPE}.${OWNED_FLAG}`] = emitted.source ?? emitted.tier;
    if (owned && sameLight(proto.light, desired)) return;
    await actor.update(update);
    return;
  }

  if (!owned) return;
  const before = proto.flags?.[SCOPE]?.[RESTORE_FLAG];
  await actor.update({ prototypeToken: {
    light: before ? stashable(before) : noLight(),
    [`flags.${SCOPE}.-=${OWNED_FLAG}`]: null,
    [`flags.${SCOPE}.-=${RESTORE_FLAG}`]: null,
  } });
}

/**
 * True if this actor could possibly be affected by a light change — used to
 * keep the hooks from touching every actor in the world on every edit.
 *
 * An actor is interesting if it emits light now, or if a token of its owns a
 * glow that may need taking off.
 */
function interesting(actor)
{
  if (!actor) return false;
  if (emittedLight(actor)) return true;
  if (actor.isToken) return Boolean(actor.token?.getFlag(SCOPE, OWNED_FLAG));
  if (actor.prototypeToken?.flags?.[SCOPE]?.[OWNED_FLAG]) return true;
  for (const scene of game?.scenes ?? [])
    for (const doc of scene.tokens ?? [])
      if (doc.actorId === actor.id && doc.getFlag(SCOPE, OWNED_FLAG)) return true;
  return false;
}

/** An owned mutation or affliction Item came or went. */
export function onItemChange(item)
{
  const actor = item?.parent;
  if (!actor?.items) return;
  // Weapons since Weapon Tags chunk 5b: equipping a Luminous weapon, or
  // changing its colour, changes the token's light.
  // Any Item carrying its own sentences since GM Effect Builder chunk 1
  // (2026-10-05): a GM can write emit-light on anything, and removing it
  // must put the token's own light back.
  // Exotica since Implants, Exotica and Figments chunk 2 (2026-10-06): the Ulfire
  // Lantern and Candle shed light while carried (ruling C 9).
  if (!["mutation", "affliction", "weaponMelee", "weaponRanged", "exotica"].includes(item.type)
      && !Array.isArray(item.flags?.vaarn?.effects)) return;
  if (!interesting(actor)) return;
  syncTokenLight(actor);
}

/**
 * The actor changed. The elixir half arrives here: the effect board stores its
 * entries in an actor flag, so adding, removing or sweeping one is an actor
 * update and there is no board-specific hook to listen to.
 */
export function onActorChange(actor, changed)
{
  const touchedBoard = changed?.flags?.[SCOPE] !== undefined
                    && ("effects" in (changed.flags?.[SCOPE] ?? {})
                        || "-=effects" in (changed.flags?.[SCOPE] ?? {}));
  if (!touchedBoard) return;
  if (!interesting(actor)) return;
  syncTokenLight(actor);
}

/** A token was placed for an actor that may already be glowing. */
export function onTokenCreate(doc)
{
  const actor = doc?.actor;
  if (!actor) return;
  const emitted = emittedLight(actor);
  if (!emitted) return;
  if (game?.users?.activeGM !== game?.user) return;
  syncOne(doc, emitted, doc.parent?.grid?.distance);
}
