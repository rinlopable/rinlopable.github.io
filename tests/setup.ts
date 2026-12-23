// loaded before every test file (bunfig.toml): folders made with makeTemp() go when the run ends
import { afterAll } from "bun:test"
import { clearTemp } from "../studio/services/temp"

afterAll(clearTemp)
