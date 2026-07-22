/**
 * One-off import: "PCM_Projects" seeded from the PureLi "Summer Backlog.xlsx"
 * SharePoint file, sheet "Smartpond-Lilypad" only.
 *
 * Creates:
 *  - a user account per real owner name in the sheet that doesn't already
 *    exist (email convention: firstname@pcmtech.com — the sheet has no real
 *    email addresses, so these are placeholders; fix in Settings if wrong),
 *  - workspace membership (role: member) + project membership for each,
 *  - the "PCM_Projects" project in the PCM workspace,
 *  - one task per line item in the sheet (127 total), assigned to the first
 *    named owner (multi-owner rows keep the full owner string in the
 *    description), with the section/category noted in the description.
 *
 * Dates: ~23 tasks had an explicit date in the sheet's weekly Gantt grid —
 * those are used as-is. The rest had no date at all (just a Gantt bar with no
 * label), so per explicit instruction they're spread as PLACEHOLDER due dates
 * across Apr 15 – Sep 15, 2026 (the sheet's own week 41–64 span) — these are
 * NOT real deadlines, just so the timeline view isn't empty.
 *
 * Usage: pnpm --filter @flowtick/db exec tsx ../../scripts/seed-pcm-projects-backlog.ts
 * Honors DATABASE_URL; defaults to the local embedded dev DB on :5433.
 */
import { createDb, createSql } from '../packages/db/src/client';
import { memberships, projectMembers, projects, tasks, users } from '../packages/db/src/schema';
import { and, eq } from 'drizzle-orm';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5433/flowtick';

const PCM_WORKSPACE_ID = '9f4fbbcf-a9b0-4c9b-b6ca-5cd83d3176e3';
const NAMAN_ID = '2448e448-a0e1-709f-e5fa-b2fd5844ed2d';

// Real names from the sheet -> placeholder email (no real emails were given).
// "Vic" and "Jerko" are the sheet's own shorthand for Victor/Yerko.
const OWNER_EMAIL: Record<string, string> = {
  Naman: 'naman@pcmtech.com',
  Carlin: 'carlin@pcmtech.com',
  Victor: 'victor@pcmtech.com',
  Vic: 'victor@pcmtech.com',
  Meng: 'meng@pcmtech.com',
  Aashish: 'aashish@pcmtech.com',
  Sean: 'sean@pcmtech.com',
  Hang: 'hang@pcmtech.com',
  Yerko: 'yerko@pcmtech.com',
  Jerko: 'yerko@pcmtech.com',
  Morgan: 'morgan@pcmtech.com',
  Kevin: 'kevin@pcmtech.com',
  Lawrence: 'lawrence@pcmtech.com',
  Handell: 'handell@pcmtech.com',
  Junaita: 'junaita@pcmtech.com',
  Alex: 'alex@pcmtech.com',
  Angela: 'angela@pcmtech.com',
  Alejendro: 'alejendro@pcmtech.com',
  Shaad: 'shaad@pcmtech.com',
  Darren: 'darren@pcmtech.com',
  Heidi: 'heidi@pcmtech.com',
  Miguel: 'miguel@pcmtech.com',
  Sam: 'sam@pcmtech.com',
  Francis: 'francis@pcmtech.com',
  Paula: 'paula@pcmtech.com',
};

interface RawTask {
  title: string;
  owners: string; // raw string as in the sheet, for the description
  primary: string | null; // key into OWNER_EMAIL, or null for group labels (Team/SQM/etc.)
  section: string;
  due: string | null; // 'YYYY-MM-DD' or null
}

const T = (title: string, owners: string, primary: string | null, section: string, due: string | null = null): RawTask => ({
  title,
  owners,
  primary,
  section,
  due,
});

const S = {
  pd: 'SmartPond — Product Development',
  prep: 'SmartPond — SurVejo Project Prep (Big Pond)',
  survejo: 'SmartPond — SurVejo Project',
  logistics: 'Lilypad — Logistics',
  admin: 'Lilypad — Administrative',
  vendor: 'Lilypad — Vendor / Manufacturing Scope',
  us: 'Lilypad — US Scope',
  basement: 'Lilypad — Basement Testing (Small Scale)',
  pond: 'Lilypad — Pond Testing (Larger Scale)',
  chile: 'Lilypad — Chile Scope',
  slide: 'Lilypad — Slide Development',
  pkg: 'Lilypad — Packaging',
  frame: 'Lilypad — Chile Scope: Frame',
  spacer: 'Lilypad — Spacer Evaporation Validation',
  weightTol: 'Lilypad — Weight Tolerance Test',
  baseMat: 'Lilypad — Lilypad Base Material Design',
  weightChamber: 'Lilypad — Weight Chamber Material Design',
  novaAndino: 'Projects — Nova Andino Litio SpA (Carmen)',
  albemarle: 'Projects — Albemarle',
  sqmPurge: 'Projects — SQM Industrial Purge',
  sqmPre: 'Projects — SQM Pre Concentration',
};

const RAW_TASKS: RawTask[] = [
  // SmartPond — Product Development
  T('AWS model integration (list of things to do)', 'Naman/Carlin', 'Naman', S.pd),
  T('AWS pipeline update', 'Naman', 'Naman', S.pd),
  T('Kiro Automated report generation', 'Victor/Naman', 'Victor', S.pd),
  T('Internal review of the report / dashboard review generation', 'Naman', 'Naman', S.pd),
  T('Aspen Software purchase', 'Aashish/Meng/Sean', 'Aashish', S.pd),
  T('Aspen with SQM data', 'Meng', 'Meng', S.pd),
  T('Aspen Implementation', 'Meng', 'Meng', S.pd),
  T('Aspen vs UNIQUAC', 'Meng', 'Meng', S.pd),
  T('Impact of Brine Depth on Modeling/Measurement', 'Meng', 'Meng', S.pd),
  T('Control Pond feedback implementation', 'Victor/Yerko', 'Victor', S.pd),
  T('3 Bouy System Hardware improvement', 'Victor', 'Victor', S.pd),
  T('BOM for 3 Bouy + Sourcing', 'Victor', 'Victor', S.pd),
  T('3 bouy Manufacturing', 'Morgan', 'Morgan', S.pd),
  T('DYP Sonar Sensor Testing', 'Victor/Kevin', 'Victor', S.pd),
  T('Density Meter Cleaning solution', 'Victor', 'Victor', S.pd),
  T('Chinese Meeting', 'Victor/Morgan', 'Victor', S.pd),

  // SurVejo Project Prep (Big Pond)
  T('Drone flyover & data collection/analysis', 'Lawrence, Handell', 'Lawrence', S.prep, '2026-05-15'),
  T('Model Review (Internal, pumping & evap)', 'Meng, Naman, Hang', 'Meng', S.prep),
  T('Big Pond model readiness', 'Victor/Naman/Meng', 'Victor', S.prep),
  T('Client meeting prep', 'Meng', 'Meng', S.prep),

  // SurVejo Project
  T('Regular visit', 'Lawrence, Yerko, Junaita', 'Lawrence', S.survejo),
  T('Field Checklist Implementation', 'Vic', 'Victor', S.survejo),
  T('New drone survey', 'Handell', 'Handell', S.survejo),
  T('Internal preparation Thursday', 'Aashish', 'Aashish', S.survejo),
  T('Risk Analysis', 'Aashish', 'Aashish', S.survejo),
  T('Dashboard Enhancements', 'Vic & Naman', 'Victor', S.survejo),
  T('MeterGroup Sensors Delivery (Jun)', 'Vic & Morgan', 'Victor', S.survejo),
  T('Sensor setup for Pan testing', 'Victor/Jerko', 'Victor', S.survejo),
  T('Upgrade the bouy seal before the deployment of big pond', 'Jerko', 'Yerko', S.survejo),
  T('Scheduled Pumping data', 'Lawrence', 'Lawrence', S.survejo),
  T('Density Meter troubleshoot', 'Victor/Jerko', 'Victor', S.survejo),
  T('Campbell Sci Ultrasonic sensor delivery', 'Victor/Morgan', 'Victor', S.survejo),
  T('Ground Station Chile manufacturing', 'Victor/Jerko', 'Victor', S.survejo),
  T('Solar & Power purchase', 'Victor/Jerko', 'Victor', S.survejo),

  // Logistics
  T('Future Unit Procurement', 'Morgan', 'Morgan', S.logistics),

  // Administrative
  T('Lilypad Onboarding Slide Deck', 'Kevin', 'Kevin', S.admin),
  T('Lilypad Inventory Tracking', 'Yerko/Miguel', 'Yerko', S.admin),
  T('Lilypad Onboarding (Alex, Angela, Alejendro)', 'Team', null, S.admin, '2026-07-07'),
  T('Subscription', 'Aashish/Victor', 'Aashish', S.admin),

  // Vendor / Manufacturing Scope
  T('US vs India vendor evaluation', 'Aashish', 'Aashish', S.vendor),
  T('Vendor hunt', 'Handell/Shaad', 'Handell', S.vendor),
  T('Update Spec sheet', 'Handell/Aashish', 'Handell', S.vendor),
  T('Vendor Selection', 'Aashish', 'Aashish', S.vendor),

  // US Scope
  T('Purchase conveyor (weed harvestor)', 'Aashish/Alex', 'Aashish', S.us),
  T('US Pond Access Search (Carnegie Lake, Princeton); Kayak Place (?)', 'Morgan', 'Morgan', S.us),
  T('Truck (Used) Purchase; F250 Long bed', 'Morgan/Darren', 'Morgan', S.us),
  T('Defensive driving training (virtual)', 'Morgan', 'Morgan', S.us),
  T('Insurance', 'Morgan', 'Morgan', S.us),
  T('Shipping of Conveyor', 'Morgan/Aashish', 'Morgan', S.us),

  // Basement Testing (Small Scale)
  T('Test planning', 'Handell/Alex', 'Handell', S.basement),
  T('Conveyor belt Evaluation', 'Handell', 'Handell', S.basement),
  T('Aquatic Weed Harvestor Evaluation', 'Handell', 'Handell', S.basement),
  T('Test Review', 'Handell', 'Handell', S.basement),

  // Pond Testing (Larger Scale)
  T('Test Planning', 'Alex/Handell', 'Alex', S.pond),
  T('Initial Pond Testing', 'Lilypad Team (US)', null, S.pond),
  T('Test prep (boom, lilypad, reels, generator)', 'Lilypad Team (US)', null, S.pond),
  T('Aquatic Weed Harvestor Evaluation', 'Alex/Handell', 'Alex', S.pond),
  T('Pond dimensions (various pond)', 'Heidi', 'Heidi', S.pond),

  // Chile Scope
  T('Chile harvesting test (wet test)', 'Junaita/Lawrence', 'Junaita', S.chile),
  T('Chile travel for Handell', 'Junaita/Lawrence', 'Junaita', S.chile),

  // Slide Development
  T('Fabrication of Slide', 'Handell', 'Handell', S.slide),
  T('Initial Testing of Slide', 'Handell', 'Handell', S.slide, '2026-06-30'),
  T('Initial Review of Slide Design', 'Handell', 'Handell', S.slide),
  T('Design of the slide', 'Aashish/Sam', 'Aashish', S.slide),
  T('Pump evaluation', 'Handell', 'Handell', S.slide),
  T('Slide Design', 'Alex/Handell', 'Alex', S.slide),
  T('Manufacturing design', 'Sam/Morgan', 'Sam', S.slide),

  // Packaging
  T('Lilypad Initial Unpacking Test', 'Handell', 'Handell', S.pkg),
  T('Pallet Purchase', 'Handell', 'Handell', S.pkg),
  T('Pallet Fabrication', 'Handell', 'Handell', S.pkg),
  T('Initial Review of Pallet Evaluation', 'Handell', 'Handell', S.pkg),
  T('New Design vs Old Design Evaluation', 'Handell', 'Handell', S.pkg),
  T('Pallet Design', 'Sam/Morgan', 'Sam', S.pkg),
  T('Chile Team review', 'Team', null, S.pkg),

  // Chile Scope: Frame
  T('Testing Adapter (slide)', 'Lawrence/Miguel', 'Lawrence', S.frame),
  T('Anchor Slide', 'Lawrence/Miguel', 'Lawrence', S.frame),

  // Spacer Evaporation Validation
  T('3D print out of designed floats; 3mm, 5mm, 7mm (x4 each)', 'Handell', 'Handell', S.spacer, '2026-06-23'),
  T('Coating of 3D prints', 'Kevin', 'Kevin', S.spacer, '2026-06-24'),
  T('Synthetic Brine Creation (Saturated NaCl + MgCl2)', 'Kevin', 'Kevin', S.spacer, '2026-06-24'),
  T('Environmental Tent Setup', 'Kevin', 'Kevin', S.spacer, '2026-06-25'),
  T('Data Collection (7mm); 5 days', 'Kevin', 'Kevin', S.spacer, '2026-06-29'),
  T('Data Collection (5mm); 5 days', 'Kevin/Angela', 'Kevin', S.spacer, '2026-07-06'),
  T('Data Collection (3mm); 5 days', 'Kevin/Angela', 'Kevin', S.spacer, '2026-07-13'),
  T('Data Review (Evaporation + Overfloating)', 'Kevin', 'Kevin', S.spacer, '2026-07-21'),

  // Weight Tolerance Test
  T('Weight vs Buoyancy (mm) vs Cost using Steel', 'Kevin', 'Kevin', S.weightTol),

  // Lilypad Base Material Design
  T('List of Possible Materials', 'Morgan/Sam', 'Morgan', S.baseMat),
  T('Cost + Coating Materials Analysis', 'Morgan/Sam', 'Morgan', S.baseMat),

  // Weight Chamber Material Design
  T('Durability Test Review; welding (waterproof); fitting; thermal expansion', 'Morgan/Sam', 'Morgan', S.weightChamber),
  T('Weight Chamber test in HAX', 'Morgan', 'Morgan', S.weightChamber),
  T('Weight Chamber Pressure Testing', 'Kevin', 'Kevin', S.weightChamber),
  T('New Weight chamber Test', 'Kevin', 'Kevin', S.weightChamber),

  // Nova Andino Litio SpA (Carmen)
  T('Test begin', 'Lawrence', 'Lawrence', S.novaAndino, '2026-06-30'),
  T('Sensor setup and testing', 'Yerko', 'Yerko', S.novaAndino),
  T('Logistics & Equipment', 'Lawrence', 'Lawrence', S.novaAndino),
  T('CNC floatation test', 'Lawrence/Yerko', 'Lawrence', S.novaAndino),
  T('Square Lilypad Float Delivery/Courier', 'Angela/Lawrence/Handell', 'Angela', S.novaAndino),
  T('Coat the Square lilypad Float', 'Miguel', 'Miguel', S.novaAndino),
  T('Density check for the pond', 'Lawrence', 'Lawrence', S.novaAndino, '2026-06-23'),
  T('Weekly Review', 'Kevin', 'Kevin', S.novaAndino),
  T('Client Presentation', 'Kevin', 'Kevin', S.novaAndino, '2026-07-24'),
  T('Internal Review (recurs weekly)', 'Kevin', 'Kevin', S.novaAndino),

  // Albemarle
  T('Technical Specifications for Albemarle test', 'Kevin', 'Kevin', S.albemarle),
  T('In-house Evaporation Pan Testing (May 20 start)', 'Lawrence/Miguel', 'Lawrence', S.albemarle, '2026-05-20'),
  T('Evaporation Pan Data Test Data review', 'Kevin', 'Kevin', S.albemarle, '2026-05-29'),
  T('Albemarle longevity test', 'Kevin/Lawrence', 'Kevin', S.albemarle, '2026-06-05'),
  T('Albemarle Test planning', 'Angela', 'Angela', S.albemarle, '2026-06-12'),
  T('Client Presentation', 'Kevin/Paula', 'Kevin', S.albemarle, '2026-06-16'),
  T('Albemarle plan for 1 month test', 'Kevin', 'Kevin', S.albemarle, '2026-06-17'),
  T('Purchase and test the equipment', 'Kevin/Lawrence', 'Kevin', S.albemarle),
  T('Low and High end analysis', 'Kevin/Lawrence', 'Kevin', S.albemarle),

  // SQM Industrial Purge
  T('Weight chamber manufacturing', 'Morgan', 'Morgan', S.sqmPurge),
  T('Cupcake floats', 'Morgan', 'Morgan', S.sqmPurge),
  T('Lilypad Manufacturing (1000 units)', 'Morgan', 'Morgan', S.sqmPurge),
  T('Logistics (Air Shipments) for weight chamber and float', 'Morgan', 'Morgan', S.sqmPurge),
  T('Logistics (Sea Shipments) for Lilypad (600 purge lilypads), extra lilypad, weight', 'Morgan', 'Morgan', S.sqmPurge),
  T('Specification Sheet Washing Machine', 'Handell', 'Handell', S.sqmPurge),
  T('Spacer installation next week (given to SQM)', 'Lawrence', 'Lawrence', S.sqmPurge),
  T('Weight chamber design for the Purge (paused)', 'Kevin/Morgan', 'Kevin', S.sqmPurge),
  T('Purge Pond review by Francis (pending)', 'Lawrence/Francis', 'Lawrence', S.sqmPurge),
  T('New Flotation Deployment with Boom (6 Diff. Config. Lilypads)', 'Lawrence/Francis', 'Lawrence', S.sqmPurge, '2026-05-26'),
  T('Purge Planning / Data Review', 'Kevin', 'Kevin', S.sqmPurge, '2026-05-20'),

  // SQM Pre Concentration
  T('Clock lilypad prototyping (HAX)', 'Kevin/Handell', 'Kevin', S.sqmPre, '2026-05-22'),
  T('Clock lilypad redesign float (HAX)', 'Heidi', 'Heidi', S.sqmPre),
  T('Clock Lilypad review (HAX)', 'Kevin', 'Kevin', S.sqmPre),
  T('Clock lilypad prototyping (Chile)', 'Lawrence/Yerko', 'Lawrence', S.sqmPre),
  T('Clock Lilypad testing in Chile', 'Handell', 'Handell', S.sqmPre),
  T('Clock Lilypad testing in HAX', 'Handell', 'Handell', S.sqmPre),
];

// Placeholder spread for undated tasks: Apr 15 – Sep 15, 2026 (the sheet's own
// week 41-64 span), in sheet order, skipping weekends. NOT real deadlines.
function spreadPlaceholderDates(list: RawTask[]): (string | null)[] {
  const undatedCount = list.filter((t) => !t.due).length;
  const rangeStart = new Date('2026-04-15T00:00:00Z').getTime();
  const rangeEnd = new Date('2026-09-15T00:00:00Z').getTime();
  const dayMs = 24 * 60 * 60 * 1000;
  const totalDays = Math.round((rangeEnd - rangeStart) / dayMs);
  const step = totalDays / Math.max(undatedCount, 1);

  let cursor = 0;
  return list.map((t) => {
    if (t.due) return t.due;
    const dayOffset = Math.round(cursor * step);
    cursor += 1;
    let d = new Date(rangeStart + dayOffset * dayMs);
    // nudge weekends to the following Monday
    const weekday = d.getUTCDay();
    if (weekday === 6) d = new Date(d.getTime() + 2 * dayMs);
    else if (weekday === 0) d = new Date(d.getTime() + 1 * dayMs);
    return d.toISOString().slice(0, 10);
  });
}

async function main() {
  const sql = createSql(DATABASE_URL, { max: 2 });
  const db = createDb(sql);

  try {
    const names = new Set(RAW_TASKS.map((t) => t.primary).filter((n): n is string => n !== null));
    names.add('Naman');

    const idByName = new Map<string, string>();
    idByName.set('Naman', NAMAN_ID);

    for (const name of names) {
      if (name === 'Naman') continue;
      const email = OWNER_EMAIL[name];
      if (!email) throw new Error(`No email mapping for owner "${name}"`);

      const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      let userId: string;
      if (existing[0]) {
        userId = existing[0].id;
      } else {
        const [row] = await db
          .insert(users)
          .values({ id: crypto.randomUUID(), email, displayName: name })
          .returning({ id: users.id });
        userId = row!.id;
        console.log(`[pcm-backlog] created user ${name} <${email}>`);
      }
      idByName.set(name, userId);

      const existingMembership = await db
        .select()
        .from(memberships)
        .where(and(eq(memberships.workspaceId, PCM_WORKSPACE_ID), eq(memberships.userId, userId)))
        .limit(1);
      if (!existingMembership[0]) {
        await db.insert(memberships).values({ workspaceId: PCM_WORKSPACE_ID, userId, role: 'member' });
      }
    }
    console.log(`[pcm-backlog] ${idByName.size} owners resolved (incl. Naman)`);

    const [project] = await db
      .insert(projects)
      .values({
        workspaceId: PCM_WORKSPACE_ID,
        name: 'PCM_Projects',
        key: 'PCMP',
        description: 'Imported from Summer Backlog.xlsx — sheet "Smartpond-Lilypad".',
        leadUserId: NAMAN_ID,
        status: 'active',
      })
      .returning();
    console.log(`[pcm-backlog] created project "${project!.name}" (${project!.id})`);

    await db.insert(projectMembers).values(
      [...idByName.values()].map((userId) => ({
        projectId: project!.id,
        userId,
        workspaceId: PCM_WORKSPACE_ID,
      })),
    );

    const dues = spreadPlaceholderDates(RAW_TASKS);
    const rows = RAW_TASKS.map((t, i) => {
      const isPlaceholder = !t.due;
      const descLines = [`**Owner (from Summer Backlog):** ${t.owners}`, `**Section:** ${t.section}`];
      if (isPlaceholder) descLines.push('_Due date is a placeholder — the sheet gave no explicit date for this task._');
      return {
        workspaceId: PCM_WORKSPACE_ID,
        projectId: project!.id,
        title: t.title,
        descriptionMd: descLines.join('\n\n'),
        assigneeId: t.primary ? idByName.get(t.primary)! : null,
        dueAt: dues[i] ? new Date(`${dues[i]}T17:00:00Z`) : null,
        sortOrder: i + 1,
        createdBy: NAMAN_ID,
      };
    });
    const inserted = await db.insert(tasks).values(rows).returning({ id: tasks.id });
    console.log(`[pcm-backlog] created ${inserted.length} tasks`);
    console.log('[pcm-backlog] done.');
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error('[pcm-backlog] failed:', err);
  process.exitCode = 1;
});
