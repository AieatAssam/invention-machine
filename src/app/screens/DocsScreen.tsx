import { ALGORITHMS } from '../lab/algorithms';

export function DocsScreen() {
  return (
    <div className="page">
      <header className="page__head">
        <div>
          <h1 className="page__title">About the lab</h1>
          <p className="page__sub">How Invention Machine simulates, scores and evolves mechanisms — and where the physics is simplified.</p>
        </div>
      </header>
      <div className="page__body prose">
        <h2>What happens when you press Start</h2>
        <ol>
          <li>A population of random machines is built from beams, plates, wheels, gears, cams, weights and joints, inside the challenge’s build area.</li>
          <li>Each machine is simulated in a background worker for the challenge’s duration. The challenge’s objectives turn what happened into a fitness score.</li>
          <li>The chosen algorithm keeps, recombines and mutates the better designs — including adding and removing parts — to form the next generation.</li>
          <li>The best design is shown in the viewport. Everything runs in your browser; nothing is uploaded.</li>
        </ol>
        <h2>Physics and its limits</h2>
        <p>Mechanisms are simulated in the plane (2D rigid bodies with contact and friction, metres and seconds) and drawn as extruded parts. Parts on different layers can pass over each other like a real linkage built on offset planes.</p>
        <p>Components are marked <strong>physical</strong> or <strong>idealised</strong> in the Inspector:</p>
        <ul>
          <li><strong>Physical</strong>: beams, plates, wheels, cams, weights and polygons; hinges, sliders and welds; contacts; motors with torque and speed limits.</li>
          <li><strong>Idealised</strong>: gear meshing (a velocity coupling, not tooth contact), springs and rods (massless), torsion springs, sensors (noise-free) and controllers.</li>
        </ul>
        <p>An integrity monitor rejects runs that gain energy from nowhere, explode numerically, sink through each other or teleport, so evolution cannot win by exploiting the solver.</p>
        <h2>Search strategies</h2>
        <dl>
          {ALGORITHMS.map((a) => <div key={a.id} style={{ marginBottom: 8 }}><dt><strong>{a.name}</strong></dt><dd style={{ margin: 0 }} className="muted">{a.desc}</dd></div>)}
        </dl>
        <h2>Reading the Lab</h2>
        <ul>
          <li><strong>Fitness chart</strong>: best-ever (bold), this generation’s best, the median, and a band of mean ± one standard deviation.</li>
          <li><strong>Diversity</strong>: how different designs are (genotypic), how differently they behave (behavioural), and how many species coexist.</li>
          <li><strong>Lineage</strong>: the ancestors of the featured design, with the operator that produced each one. Dashed magenta links are second parents from crossover.</li>
          <li><strong>Colours</strong>: cyan measures, amber is energy and actuators, green succeeds, red fails, magenta marks sensors and idealised parts. Population tiles are coloured by species.</li>
        </ul>
        <h2>Keyboard</h2>
        <ul>
          <li><kbd>Space</kbd> play or pause the viewport · <kbd>.</kbd> step one frame · <kbd>[</kbd> <kbd>]</kbd> slower / faster · <kbd>Home</kbd> restart</li>
          <li>Charts: focus a chart and use <kbd>←</kbd> <kbd>→</kbd> to read values. Lineage: arrow keys pan, <kbd>+</kbd> <kbd>−</kbd> zoom, <kbd>0</kbd> fits.</li>
          <li>Panel dividers can be focused and moved with the arrow keys.</li>
        </ul>
        <h2>Your data</h2>
        <p>Experiments, checkpoints, saved inventions and custom challenges are stored in this browser (IndexedDB). Export everything as one JSON file from Settings; imported files are treated as data only and never executed.</p>
      </div>
    </div>
  );
}
