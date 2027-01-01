# CircuitFab

A free electronics lab that runs in your browser. Build a circuit, watch the current flow, and if something burns out, find out why.

**Try it:** https://circuitfab.vercel.app

![CircuitFab](public/share.png)

- **131 parts**, from batteries, motors and sensors to logic chips, an ALU, an FPGA cell and an Arduino Uno
- **A full course**, from "electricity needs a loop" to building a small computer. The simulator checks every step
- **Circuit check** explains mistakes in plain words with the real numbers, and offers a fix
- **Checked against ngspice.** See the Accuracy page, including where it is less exact
- No account and no install. Projects are saved in your browser

## Run it yourself

```bash
npm install
npm run dev
```

`npm test` runs the physics tests, a behaviour test for every added part, and a player that works through every lesson on the real engine.

## How it is put together

| Path | What it does |
| --- | --- |
| `src/lib/physics.ts` | The circuit solver (modified nodal analysis with Newton iteration) |
| `src/lib/moreParts.ts` | The extended parts. One entry describes a part's pins, limits, behaviour and drawing |
| `src/lib/doctor.ts` | The circuit check |
| `src/lib/course/` | Lessons. One file per unit |
| `src/pages/` | Home, project gallery, course, lesson panel, accuracy |

To add a part, add one `part(...)` entry in `moreParts.ts` and a test in `tests/parts.test.ts`.
To add a lesson, copy one in `src/lib/course/` and run `node --experimental-strip-types tests/course-check.ts`.

Based on [CircuitsFab by Sankalp](https://github.com/Sankalp-coder-dev/CircuitsFab), used under the MIT License. This version adds the extended parts, course, project gallery, circuit check, accuracy comparison and the 3D view in `src/lib/scene3d.ts`.

MIT License. See [LICENSE](./LICENSE) and [CONTRIBUTING.md](./CONTRIBUTING.md).
