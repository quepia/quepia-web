import assert from "node:assert/strict"
import test from "node:test"
import { collectProjectIds, flattenWorkProjects } from "./project-tree.ts"

const tree = [
  { id: "cliente-con-icono-carpeta", icon: "folder", children: [] },
  { id: "grupo", icon: "folder", children: [
    { id: "a", icon: "hash", children: [{ id: "a1", icon: "hash" }] },
    { id: "b", icon: "video" },
  ] },
]

test("un cliente con ícono de carpeta sigue siendo un cliente", () => {
  assert.deepEqual(flattenWorkProjects(tree).map((p) => p.id), ["cliente-con-icono-carpeta", "a", "a1", "b"])
})

test("junta los ids de todos los niveles", () => {
  assert.deepEqual(collectProjectIds(tree[1]), ["grupo", "a", "a1", "b"])
})
