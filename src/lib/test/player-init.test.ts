import { PlayerIndex } from "factorio:runtime"
import expect from "tstl-expect"
import { Mutable } from "../_util"
import { getPlayerData } from "../player-init"

declare const storage: {
  players?: Mutable<GlobalPlayerData>
}

const playerIndex = 1 as PlayerIndex

describe("getPlayerData()", () => {
  let savedPlayers: Mutable<GlobalPlayerData> | nil
  before_each(() => {
    savedPlayers = storage.players
  })
  after_each(() => {
    storage.players = savedPlayers
  })

  test("returns existing data", () => {
    expect(getPlayerData(playerIndex)).toBe(storage.players![playerIndex])
  })

  test("initializes and stores missing data", () => {
    storage.players = {}
    const data = getPlayerData(playerIndex)
    expect(storage.players[playerIndex]).toBe(data)
    expect(data.projectPlayerData).toEqual(new LuaMap())
  })

  test("works if storage.players does not exist", () => {
    storage.players = nil
    const data = getPlayerData(playerIndex)
    expect(storage.players![playerIndex]).toBe(data)
  })

  test("errors without storing anything if the player does not exist", () => {
    const index = 1000 as PlayerIndex
    expect(() => getPlayerData(index)).toError()
    expect(storage.players![index]).toBeNil()
  })
})
