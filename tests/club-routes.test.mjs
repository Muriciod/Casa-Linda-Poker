import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

async function load(name) {
  const source = readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

const { clubHref, readClubRoute } = await load("club-routes");
const { buildPlayerProfiles, findLinkedProfile, profileLinkKey } = await load("player-statistics");

test("the public URLs round-trip the resource ID, including punctuation and accents", () => {
  const id = "legacy:Lucía + Ana/1? #";
  for (const view of ["summary", "stats", "live", "cashout"]) {
    const route = { view, id };
    assert.deepEqual(readClubRoute(new URL(clubHref(route), "https://example.test").search), route);
  }
  assert.deepEqual(readClubRoute("?vista=historial").view, "history");
  assert.deepEqual(readClubRoute("?setup=private").view, "home");
});

test("empty, ambiguous and unknown links have an invalid destination", () => {
  for (const query of ["?partida=", "?jugador=", "?jugador=a&partida=b", "?partida=a&partida=b", "?vista=desconocida"]) {
    assert.deepEqual(readClubRoute(query), { view: "invalid" });
  }
});

test("a stored participant link still resolves after the historical player joins the roster", () => {
  const games = [{ id: "partida", startedAt: "2026-12-10", status: "finalized", players: [{ id: "legacy-id", name: "Lucía" }] }];
  const [legacy] = buildPlayerProfiles(games, []);
  const link = profileLinkKey(legacy);
  const registered = buildPlayerProfiles(games, [{ id: "roster-id", name: "Lucía", kind: "permanente" }]);
  assert.equal(link, "id:legacy-id");
  assert.equal(findLinkedProfile(registered, link)?.key, "id:roster-id");
  assert.equal(findLinkedProfile(registered, "id:missing"), undefined);
});
