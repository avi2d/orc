# Changelog

Every release of `orc`, newest first, written by the release from its conventional commits.

## 0.27.0

Released 2026-12-10.

### Features

- **run:** run review.run on the Orc runner with quota checks, slots and crash recovery [#608](https://github.com/avi2d/orc/pull/608)
- **review:** add orc-review run command [#600](https://github.com/avi2d/orc/pull/600)
- **run:** add review adapter for review.run commands [#598](https://github.com/avi2d/orc/pull/598)
- **run:** stage and reconcile legacy backlog imports in SQLite [#594](https://github.com/avi2d/orc/pull/594)
- **run:** add GitLab delivery adapter for merge request publication and proposal reads [#586](https://github.com/avi2d/orc/pull/586)
- **dash:** read CI, workflow schedules and task reports from saved snapshots [#587](https://github.com/avi2d/orc/pull/587)
- **run:** add conversation adapter for chat and assistant replies [#590](https://github.com/avi2d/orc/pull/590)
- **run:** add GitHub write adapter for publish, update-branch and merge [#583](https://github.com/avi2d/orc/pull/583)
- **run:** add a dispatch quota adapter that reads subquo snapshots [#584](https://github.com/avi2d/orc/pull/584)
- **review:** add review package with reviewer pick and turn engine [#575](https://github.com/avi2d/orc/pull/575)
- **run:** accept executor attempts through orc runner queue [#579](https://github.com/avi2d/orc/pull/579)
- **run:** add SQLite dispatch store for tasks, attempts, commands and observations [#578](https://github.com/avi2d/orc/pull/578)
- **review:** add sandboxed review agent launcher [#576](https://github.com/avi2d/orc/pull/576)
- **run:** add read-only GitHub adapter for batched observations [#581](https://github.com/avi2d/orc/pull/581)
- **run:** add dispatch transition rules for tasks, attempts and questions [#577](https://github.com/avi2d/orc/pull/577)
- **run:** page recorded runs with orc runs --json --local --limit and --after [#569](https://github.com/avi2d/orc/pull/569)
- **herdr-app:** show changed files as a folder tree [#561](https://github.com/avi2d/orc/pull/561)
- **herdr-app:** show OpenCode model icons [#554](https://github.com/avi2d/orc/pull/554)
- **herdr-app:** make Chat the first tab [#528](https://github.com/avi2d/orc/pull/528)
- **herdr-app:** move Resources and Inbox beside Settings [#526](https://github.com/avi2d/orc/pull/526)
- **herdr-app:** add chat button to tabs bar [#517](https://github.com/avi2d/orc/pull/517)
- **herdr-app:** add saved Orc situations that open in the Herdr App [#516](https://github.com/avi2d/orc/pull/516)
- **herdr-app:** show a monitor icon beside machine names [#521](https://github.com/avi2d/orc/pull/521)
- **schema:** read quota only through subquo [#519](https://github.com/avi2d/orc/pull/519)
- **herdr-app:** show dispatch machines in Settings [#512](https://github.com/avi2d/orc/pull/512)
- **herdr-app:** support scratch checks on Linux and WSL2 [#518](https://github.com/avi2d/orc/pull/518)
- **herdr-app:** add Settings tab for local Orc files and beat waits [#503](https://github.com/avi2d/orc/pull/503)
- **run:** add configurable dispatch machine priority [#511](https://github.com/avi2d/orc/pull/511)
- **run:** pick reviewers from a per-writer-model map with two reviews [#506](https://github.com/avi2d/orc/pull/506)
- **herdr-app:** rebuild the Agents Review tab [#505](https://github.com/avi2d/orc/pull/505)
- **run:** add orc app settings to read and validate Orc settings [#502](https://github.com/avi2d/orc/pull/502)
- **herdr-app:** render Markdown in Inbox, Board and Resources [#501](https://github.com/avi2d/orc/pull/501)
- **herdr-app:** show run reviews and reports in Agents [#499](https://github.com/avi2d/orc/pull/499)
- **run:** remove the no-mistakes delivery mode [#500](https://github.com/avi2d/orc/pull/500)
- **herdr-app:** render Markdown in Thread and Agents turn messages at body size [#498](https://github.com/avi2d/orc/pull/498)
- **herdr-app:** add Agent decisions to the Inbox and let owners replace parked answers [#494](https://github.com/avi2d/orc/pull/494)
- **herdr-app:** apply the approved shadcn Nova kit across Orc and the gallery [#492](https://github.com/avi2d/orc/pull/492)
- **herdr-app:** rebuild the thread as a shadcn-style conversation with avatars [#491](https://github.com/avi2d/orc/pull/491)
- **run:** add orc runs cleanup to delete finished run history and worktrees [#489](https://github.com/avi2d/orc/pull/489)
- **herdr-app:** add the Orc design system layout [#476](https://github.com/avi2d/orc/pull/476)

### Fixes

- **run:** recover review slots left by an earlier boot [#610](https://github.com/avi2d/orc/pull/610)
- **tests:** keep the app log when the ORC-40 herdr launcher fails [#607](https://github.com/avi2d/orc/pull/607)
- **run:** verify a checkpoint before resuming an interrupted run [#592](https://github.com/avi2d/orc/pull/592)
- **run:** hide closed-task items from the Inbox when the close cannot withdraw them [#571](https://github.com/avi2d/orc/pull/571)
- **test:** supply the executor for legacy review replay [#589](https://github.com/avi2d/orc/pull/589)
- **run:** keep one heavy watch per home and report a paused watch group [#568](https://github.com/avi2d/orc/pull/568)
- **quota:** drop the retired quota-axi window source and its runway wording [#567](https://github.com/avi2d/orc/pull/567)
- **herdr-app:** retry a failed Inbox badge count every 2 s so the badge no longer flakes [#558](https://github.com/avi2d/orc/pull/558)
- **run:** write five author sections and refresh the Orc validation record in place [#565](https://github.com/avi2d/orc/pull/565)
- **tests:** retry slow Qase attachment uploads and reuse artifacts on rerun [#557](https://github.com/avi2d/orc/pull/557)
- include OpenCode icons in pack expectations [#556](https://github.com/avi2d/orc/pull/556)
- **herdr-app:** show the Settings read failure reason [#555](https://github.com/avi2d/orc/pull/555)
- **herdr-app:** show Inbox read notes inside the centred column [#549](https://github.com/avi2d/orc/pull/549)
- **herdr-app:** ignore other labs in the scratch app fleet guard [#548](https://github.com/avi2d/orc/pull/548)
- **herdr-app:** show failed runs once and load their output [#541](https://github.com/avi2d/orc/pull/541)
- **herdr-app:** make Thread and Inbox answers readable [#537](https://github.com/avi2d/orc/pull/537)
- **run:** keep reviews from parking on an unreturned five-hour quota window [#538](https://github.com/avi2d/orc/pull/538)
- **herdr-app:** restore chat, shortcuts, and file opening [#535](https://github.com/avi2d/orc/pull/535)
- **herdr-app:** put settings last in toolbar [#534](https://github.com/avi2d/orc/pull/534)
- **herdr-app:** render failed runs and capture any fixture view [#533](https://github.com/avi2d/orc/pull/533)
- **herdr-app:** make workspace shortcuts and chat focus reliable [#531](https://github.com/avi2d/orc/pull/531)
- **schema:** join OpenCode Go windows across quota readers [#529](https://github.com/avi2d/orc/pull/529)
- **herdr-app:** align Settings sidebar with Agents [#527](https://github.com/avi2d/orc/pull/527)
- **tests:** fail at once when the fixture serve command is signalled [#524](https://github.com/avi2d/orc/pull/524)
- **tests:** check custom XDG_STATE_HOME in fixture live core guard [#522](https://github.com/avi2d/orc/pull/522)
- **tests:** bound native fixture App copy and control commands [#523](https://github.com/avi2d/orc/pull/523)
- **run:** settle tasks without a gap and recheck room after a claim [#520](https://github.com/avi2d/orc/pull/520)
- **run:** hold a repeated resume without repeating the answered question [#514](https://github.com/avi2d/orc/pull/514)
- **run:** fail a run when its agent fails and name the account to sign in [#509](https://github.com/avi2d/orc/pull/509)
- **run:** keep Pi starting under Node by loading bun:ffi lazily [#513](https://github.com/avi2d/orc/pull/513)
- **run:** escalate release questions to the owner without catching routine ones [#508](https://github.com/avi2d/orc/pull/508)
- **herdr-app:** restore text selection and tab focus [#510](https://github.com/avi2d/orc/pull/510)
- **herdr-app:** put Description first on Board tasks [#507](https://github.com/avi2d/orc/pull/507)
- **herdr-app:** open task descriptions by default [#504](https://github.com/avi2d/orc/pull/504)
- **herdr-app:** draw only nearby Agents turns and speed up the Braille spinner [#496](https://github.com/avi2d/orc/pull/496)
- rename captain to owner across orc [#493](https://github.com/avi2d/orc/pull/493)
- **run:** pass the installed tool-time cap to unsandboxed Pi [#486](https://github.com/avi2d/orc/pull/486)
- **run:** park unanswered image-allowance questions with their choices [#485](https://github.com/avi2d/orc/pull/485)
- **run:** keep the reviewer session path [#484](https://github.com/avi2d/orc/pull/484)
- **run:** show full run-died IDs in answer examples [#482](https://github.com/avi2d/orc/pull/482)
- **herdr-app:** stop nested run list scrolling from also scrolling the page [#481](https://github.com/avi2d/orc/pull/481)
- **herdr-app:** keep events in chronological order in the Thread [#480](https://github.com/avi2d/orc/pull/480)
- **herdr-app:** show PR step result on the Agents tab when it keeps no log [#478](https://github.com/avi2d/orc/pull/478)
- **herdr-app:** show a merging state on the agent row and settle it when the merge ends [#479](https://github.com/avi2d/orc/pull/479)
- **run:** name show --json as the step id source in the run-died pointer [#471](https://github.com/avi2d/orc/pull/471)

## 0.26.0

Released 2026-11-28.

### Features

- **herdr-app:** show machine overview and subscriptions in the herdr app [#475](https://github.com/avi2d/orc/pull/475)
- **run:** add pinnedOnly machines that only run explicitly pinned tasks [#464](https://github.com/avi2d/orc/pull/464)
- **herdr-app:** rebuild the Agents page from the approved round-6 design [#455](https://github.com/avi2d/orc/pull/455)
- **herdr-app:** show why a parked task waits for a reviewer in its Info tab [#458](https://github.com/avi2d/orc/pull/458)
- **run:** pick a reviewer from a quota-ranked chain and park the run when none has room [#454](https://github.com/avi2d/orc/pull/454)
- **run:** fix loop with config-held round limits and stop rules [#453](https://github.com/avi2d/orc/pull/453)
- **run:** give orc PR bodies a fixed structure and an optional mermaid diagram [#450](https://github.com/avi2d/orc/pull/450)
- **run:** add orc metrics command for failed steps, gate stops, minutes, fix rounds [#444](https://github.com/avi2d/orc/pull/444)
- **run:** pick the review turn's reviewer from a quota-checked chain [#448](https://github.com/avi2d/orc/pull/448)
- **run:** list why each remaining finding was left in an orc PR body [#447](https://github.com/avi2d/orc/pull/447)
- **run:** add project review path rules to the orc-mode review [#446](https://github.com/avi2d/orc/pull/446)
- **run:** list review findings in the PR body [#442](https://github.com/avi2d/orc/pull/442)
- **run:** read quota through the subquo dependency [#432](https://github.com/avi2d/orc/pull/432)
- **run:** group decisions by owner and agent in every listing [#428](https://github.com/avi2d/orc/pull/428)

### Fixes

- **herdr-app:** open web links in the browser from every tab [#474](https://github.com/avi2d/orc/pull/474)
- **herdr-app:** compact runs header and pin project dropdown to its selector [#472](https://github.com/avi2d/orc/pull/472)
- **run:** treat subquo not_returned windows as missing [#468](https://github.com/avi2d/orc/pull/468)
- **run:** create file-claim lock guard with mode 0600 on macOS [#462](https://github.com/avi2d/orc/pull/462)
- **herdr-app:** show Claude quota failures, awaiting rows, Inbox and render error [#460](https://github.com/avi2d/orc/pull/460)
- **run:** list ask-user review findings in the PR body instead of stopping the loop [#457](https://github.com/avi2d/orc/pull/457)
- **run:** write the PR body Why from the branch diff, not the task file [#452](https://github.com/avi2d/orc/pull/452)
- **run:** take file claims on native Windows through LockFileEx [#451](https://github.com/avi2d/orc/pull/451)
- **run:** default to no per-agent sandbox and make docs and help say so [#443](https://github.com/avi2d/orc/pull/443)
- **session-quota:** show claude windows in the Herdr resources tab [#445](https://github.com/avi2d/orc/pull/445)
- resolve package preloads in the Stryker bun runner [#436](https://github.com/avi2d/orc/pull/436)
- **run:** share task front schema from orc-schema and launch the bundled bin.js [#437](https://github.com/avi2d/orc/pull/437)
- **deps:** clear the 11 open dependency advisories [#438](https://github.com/avi2d/orc/pull/438)
- **herdr-app:** hide bookkeeping holds from the Inbox and keep link sentences whole [#430](https://github.com/avi2d/orc/pull/430)
- **herdr-app:** load Resources tab in background and show every quota account [#429](https://github.com/avi2d/orc/pull/429)
- **herdr-app:** virtualize the card, rail and inbox lists so scrolling stays fast [#427](https://github.com/avi2d/orc/pull/427)
- **herdr-app:** label retried runs as Retried, not Sent back [#426](https://github.com/avi2d/orc/pull/426)
- **run:** record who decided in Orc [#422](https://github.com/avi2d/orc/pull/422)

### Performance

- **run:** poll answers and tokens every 250 ms and speed up text measuring [#440](https://github.com/avi2d/orc/pull/440)

## 0.25.0

Released 2026-11-26.

### Features

- **run:** install compiled Orc through npm [#420](https://github.com/avi2d/orc/pull/420)
- **run:** report machine placement decisions in each beat [#397](https://github.com/avi2d/orc/pull/397)
- fix orc review findings in two rounds [#390](https://github.com/avi2d/orc/pull/390)
- **run:** queue rebases for conflicting pull requests [#383](https://github.com/avi2d/orc/pull/383)
- **run:** record review findings in orc delivery [#382](https://github.com/avi2d/orc/pull/382)
- **run:** retry a stalled run once [#381](https://github.com/avi2d/orc/pull/381)
- **run:** send red CI checks back once [#377](https://github.com/avi2d/orc/pull/377)
- **run:** end runs at PR open and let the beat read PR checks [#370](https://github.com/avi2d/orc/pull/370)
- **run:** add orc delivery mode [#373](https://github.com/avi2d/orc/pull/373)
- **herdr-app:** show merge stages on the Approve button [#374](https://github.com/avi2d/orc/pull/374)
- **run:** add orc backlog retry to run a failed or stopped task again [#371](https://github.com/avi2d/orc/pull/371)
- **run:** record the review step in run history and show it in orc show [#361](https://github.com/avi2d/orc/pull/361)
- ship compiled dashboard commands [#366](https://github.com/avi2d/orc/pull/366)

### Fixes

- **run:** clarify hand-started run terminology in sandbox help [#418](https://github.com/avi2d/orc/pull/418)
- **run:** state that queued tasks run without a per-agent sandbox [#414](https://github.com/avi2d/orc/pull/414)
- defer non-error findings at later review gates [#409](https://github.com/avi2d/orc/pull/409)
- **herdr-app:** toggle runs filters on mouse down [#408](https://github.com/avi2d/orc/pull/408)
- **run:** report deferred no-mistakes findings [#407](https://github.com/avi2d/orc/pull/407)
- refuse wrapped path test runs [#406](https://github.com/avi2d/orc/pull/406)
- **test:** stop detached runner fixture leaks [#404](https://github.com/avi2d/orc/pull/404)
- **run:** run build and typecheck inside the lint check [#405](https://github.com/avi2d/orc/pull/405)
- refresh local agent output independently [#403](https://github.com/avi2d/orc/pull/403)
- **run:** bring the orc merge e2e file under its CI time limit [#398](https://github.com/avi2d/orc/pull/398)
- allow merging PRs with no recorded state [#402](https://github.com/avi2d/orc/pull/402)
- **run:** finish a grabbed backlog write when the beat times out [#401](https://github.com/avi2d/orc/pull/401)
- keep configured Claude account names on their own rows [#394](https://github.com/avi2d/orc/pull/394)
- **run:** recover merge facts from the forge [#393](https://github.com/avi2d/orc/pull/393)
- remove retained agent folders after resume [#392](https://github.com/avi2d/orc/pull/392)
- **run:** explain omitted review question text [#386](https://github.com/avi2d/orc/pull/386)
- link report runs to agent report [#388](https://github.com/avi2d/orc/pull/388)
- **run:** release claim locks when their owner dies [#387](https://github.com/avi2d/orc/pull/387)
- **run:** escalate a decider answer its quoted rule does not support [#384](https://github.com/avi2d/orc/pull/384)
- **run:** rerun a red PR's failed Actions jobs once before raising check-red [#375](https://github.com/avi2d/orc/pull/375)
- **run:** remove redundant agent environment flag [#379](https://github.com/avi2d/orc/pull/379)
- **run:** retry a dead run once before closing its task failed [#376](https://github.com/avi2d/orc/pull/376)
- **run:** load project agent files before personal ones and extend reviewer prompt [#372](https://github.com/avi2d/orc/pull/372)
- **run:** stop chat and Pi when the drawer closes or the session file is removed [#368](https://github.com/avi2d/orc/pull/368)
- **run:** keep a task started when its ssh result read times out [#369](https://github.com/avi2d/orc/pull/369)
- **run:** route heavy stand-in calls through the compiled orc [#367](https://github.com/avi2d/orc/pull/367)
- **run:** stop sending review findings to the owner on guarded words [#363](https://github.com/avi2d/orc/pull/363)
- **run:** carry an owner's answer from its closed item into the task file [#364](https://github.com/avi2d/orc/pull/364)
- **run:** share pinned Pi git packages between runs instead of copying them [#359](https://github.com/avi2d/orc/pull/359)

## 0.24.0

Released 2026-11-25.

### Features

- **run:** attach compiled orc builds to each release [#355](https://github.com/avi2d/orc/pull/355)
- **run:** pick models per task with dispatch rules [#354](https://github.com/avi2d/orc/pull/354)

### Fixes

- **run:** let a compiled orc update through its launcher [#357](https://github.com/avi2d/orc/pull/357)
- **run:** settle routine questions and retry runs that died for a retryable reason [#356](https://github.com/avi2d/orc/pull/356)

## 0.23.0

Released 2026-11-25.

### Features

- **run:** run tasks on OpenAI and OpenCode Go subscriptions beside Claude [#352](https://github.com/avi2d/orc/pull/352)
- **run:** update Orc from the dispatch beat [#349](https://github.com/avi2d/orc/pull/349)

## 0.22.0

Released 2026-11-25.

### Features

- **run:** build the heavy stand-in as a Bun bytecode binary [#345](https://github.com/avi2d/orc/pull/345)
- **run:** close parked tasks whose work merged elsewhere [#348](https://github.com/avi2d/orc/pull/348)
- **herdr-app:** show user-owned attention with answers on the card [#347](https://github.com/avi2d/orc/pull/347)
- **run:** merge a done task's green PR by itself on yolo projects [#338](https://github.com/avi2d/orc/pull/338)
- **herdr-app:** replace Runs filter chips with Project and Status selects [#341](https://github.com/avi2d/orc/pull/341)

### Fixes

- **run:** read bundled assets from the compiled orc [#340](https://github.com/avi2d/orc/pull/340)
- **run:** reuse a completed review when a resumed direct-PR run's branch is unchanged [#342](https://github.com/avi2d/orc/pull/342)

## 0.21.0

Released 2026-11-24.

### Features

- **run:** refuse test runners called by node_modules/.bin path [#332](https://github.com/avi2d/orc/pull/332)
- **schema:** read account names from orc quota --json, drop clauth profiles [#336](https://github.com/avi2d/orc/pull/336)
- **run:** compile orc to a Bun bytecode file that spawns itself [#331](https://github.com/avi2d/orc/pull/331)
- **run:** refuse node --test, pytest, make test, deno test and cargo t runners [#334](https://github.com/avi2d/orc/pull/334)
- **herdr-app:** add Summary view for Checks steps in the Agents tab [#335](https://github.com/avi2d/orc/pull/335)
- **run:** add agent wrappers that refuse test runners in no-mistakes agents [#327](https://github.com/avi2d/orc/pull/327)

### Fixes

- **run:** count review logs as run output [#337](https://github.com/avi2d/orc/pull/337)
- **run:** pass the tool-time-cap extension to agents in the nono sandbox [#330](https://github.com/avi2d/orc/pull/330)
- **quota:** drop clauth saved-profiles source from the dashboard quota panel [#329](https://github.com/avi2d/orc/pull/329)
- **run:** route review questions to the decider by the owner action they ask for [#328](https://github.com/avi2d/orc/pull/328)

## 0.20.0

Released 2026-11-24.

### Features

- **quota:** show orc quota accounts in the dashboard quota panel [#324](https://github.com/avi2d/orc/pull/324)
- **run:** merge a behind PR without update if no files shared, alarm on failed main CI [#322](https://github.com/avi2d/orc/pull/322)
- **run:** print the beat quota with orc quota --json [#319](https://github.com/avi2d/orc/pull/319)
- **run:** run a recorded review turn in direct-PR delivery [#310](https://github.com/avi2d/orc/pull/310)
- **run:** refuse test runners in --sandbox none Pi sessions through the heavy stand-in [#308](https://github.com/avi2d/orc/pull/308)
- **run:** answer review questions by their Recommended: line [#315](https://github.com/avi2d/orc/pull/315)
- **run:** drop session/agent once a run ends done or failed [#314](https://github.com/avi2d/orc/pull/314)
- **run:** let the beat pick an account across Claude, OpenAI and OpenCode [#312](https://github.com/avi2d/orc/pull/312)
- **run:** read beat quota from subquo read --json snapshot [#300](https://github.com/avi2d/orc/pull/300)
- **run:** refuse local test runners inside the default nono sandbox [#307](https://github.com/avi2d/orc/pull/307)
- **trials:** show task wait state and pull request link on bb Board page [#305](https://github.com/avi2d/orc/pull/305)

### Fixes

- **run:** refuse test runners in Orc run steps with PATH-first stand-ins [#323](https://github.com/avi2d/orc/pull/323)
- **run:** leave clean behind branches alone during Orc delivery [#321](https://github.com/avi2d/orc/pull/321)
- **run:** judge decider never-decide guard by intent not single words [#320](https://github.com/avi2d/orc/pull/320)
- **run:** hold repeat resumes that park with nothing new [#309](https://github.com/avi2d/orc/pull/309)
- **trials:** run the bb trial beside the captain's own bb settings [#318](https://github.com/avi2d/orc/pull/318)
- **herdr-app:** show what Awaiting you cards need [#317](https://github.com/avi2d/orc/pull/317)
- **herdr-app:** show settled runs and configured projects [#316](https://github.com/avi2d/orc/pull/316)
- **run:** park an unchanged gate for the owner instead of restarting it [#313](https://github.com/avi2d/orc/pull/313)
- **trials:** build the orc Board bb plugin inside its own folder [#311](https://github.com/avi2d/orc/pull/311)
- **run:** leave repository tests to GitHub CI [#304](https://github.com/avi2d/orc/pull/304)
- **run:** tolerate punctuation differences in decider rule quotes [#303](https://github.com/avi2d/orc/pull/303)

## 0.19.0

Released 2026-11-23.

### Features

- **run:** derive each board task next action from backlog JSON [#296](https://github.com/avi2d/orc/pull/296)
- **run:** sign opencode in with orc login in its own account folder [#287](https://github.com/avi2d/orc/pull/287)
- **run:** sign claude-second in through a private browser window [#288](https://github.com/avi2d/orc/pull/288)
- **run:** add openai sign-in through Codex login [#286](https://github.com/avi2d/orc/pull/286)
- **run:** add orc login with per-account folders and Claude sign-in [#263](https://github.com/avi2d/orc/pull/263)
- **docs:** keep map node text under 40 characters, with details in the control [#282](https://github.com/avi2d/orc/pull/282)
- **docs:** add details control to every map node [#280](https://github.com/avi2d/orc/pull/280)
- **herdr-app:** open Inbox from Awaiting you counts [#277](https://github.com/avi2d/orc/pull/277)
- **run:** gate direct PR runs on GitHub CI check verdict [#271](https://github.com/avi2d/orc/pull/271)
- **run:** require outcomes and recommendation on orc_ask questions [#272](https://github.com/avi2d/orc/pull/272)
- **run:** report the decider's recommended option and mark it in the Inbox [#268](https://github.com/avi2d/orc/pull/268)
- **run:** give beat attention items subject, options with outcomes and recommendation [#270](https://github.com/avi2d/orc/pull/270)

### Fixes

- **run:** fall back to project tool when heavy stand-in has no recorded path [#290](https://github.com/avi2d/orc/pull/290)
- **run:** pin platform-node-shared so packed CLI starts after clean install [#289](https://github.com/avi2d/orc/pull/289)
- **run:** prove scoped tarball with npm pack and use object repository form [#285](https://github.com/avi2d/orc/pull/285)
- **run:** report overturned answers as undelivered and narrow decider quotes [#281](https://github.com/avi2d/orc/pull/281)
- **run:** recover grabs after owner pid reuse [#269](https://github.com/avi2d/orc/pull/269)

## 0.18.0

Released 2026-11-20.

### Features

- **run:** take implementer and fixer thinking levels from the beat [#261](https://github.com/avi2d/orc/pull/261)
- **herdr-app:** add Inbox tab on cmd-4 with answer and Approve actions [#265](https://github.com/avi2d/orc/pull/265)
- **run:** add reviewer agent with bundled prompt and override chain [#266](https://github.com/avi2d/orc/pull/266)
- **chat:** add attention queue read and answer tools [#260](https://github.com/avi2d/orc/pull/260)
- **run:** add orc update to install the newest published orc [#259](https://github.com/avi2d/orc/pull/259)
- **run:** report the orc version running on each machine [#256](https://github.com/avi2d/orc/pull/256)
- **run:** add chat tools for stop, drop, send-back, note, depend and thread [#255](https://github.com/avi2d/orc/pull/255)
- **run:** orc merge updates a PR behind its base and merges after checks pass [#234](https://github.com/avi2d/orc/pull/234)
- **docs:** give map colours one meaning each and add a legend [#247](https://github.com/avi2d/orc/pull/247)
- **docs:** open docs pages from the home scheme and link the map in its bar [#245](https://github.com/avi2d/orc/pull/245)
- **docs:** keep several map blocks open and correct run question paths [#244](https://github.com/avi2d/orc/pull/244)
- **docs:** give the docs site the watercolor paper look [#243](https://github.com/avi2d/orc/pull/243)
- **docs:** give the docs site the Paint look [#240](https://github.com/avi2d/orc/pull/240)
- **herdr-app:** add inbox model for open questions, decisions, holds and PR approvals [#238](https://github.com/avi2d/orc/pull/238)
- **run:** read quota-axi per-provider JSON in beat quota reader [#232](https://github.com/avi2d/orc/pull/232)
- **run:** hand the implementer and fixer models from the beat to orc run [#225](https://github.com/avi2d/orc/pull/225)

### Fixes

- **run:** keep flags out of backlog answer words [#262](https://github.com/avi2d/orc/pull/262)
- **run:** park unanswerable review findings and gate cap as questions [#258](https://github.com/avi2d/orc/pull/258)
- **run:** answer repeated parked question on its open entry [#235](https://github.com/avi2d/orc/pull/235)
- **run:** accept decider quotes that sit inside a longer line [#233](https://github.com/avi2d/orc/pull/233)
- **docs:** hide the heading anchor on every h1 [#249](https://github.com/avi2d/orc/pull/249)
- **herdr-app:** scroll each Board column on its own [#236](https://github.com/avi2d/orc/pull/236)
- **run:** group resumed run carried steps under their origin run [#230](https://github.com/avi2d/orc/pull/230)

## 0.17.0

Released 2026-11-15.

### Features

- **herdr-app:** open every Pi session step in Turns with numbered turns and calls [#227](https://github.com/avi2d/orc/pull/227)
- **herdr-app:** show full backlog thread with answerable picture options [#219](https://github.com/avi2d/orc/pull/219)

### Fixes

- **herdr-app:** show queue position for tasks waiting in pueue [#229](https://github.com/avi2d/orc/pull/229)
- **herdr-app:** open PR addresses in the default browser on click [#226](https://github.com/avi2d/orc/pull/226)
- **herdr-app:** show Board task panel only for the selected card [#224](https://github.com/avi2d/orc/pull/224)
- **run:** recover tasks left under grabbed names by killed processes [#222](https://github.com/avi2d/orc/pull/222)
- **run:** park a re-asked question once so one answer resumes the task [#218](https://github.com/avi2d/orc/pull/218)
- **run:** set orc pueue group parallel limit from machine slots [#223](https://github.com/avi2d/orc/pull/223)
- **run:** guard look, legal and login questions and answer recommended options [#216](https://github.com/avi2d/orc/pull/216)

## 0.16.0

Released 2026-11-15.

### Features

- **herdr-app:** agents turns view, changes column, and approve and merge [#215](https://github.com/avi2d/orc/pull/215)
- **herdr-app:** show the selected task in a task panel [#214](https://github.com/avi2d/orc/pull/214)
- **run:** add orc backlog send-back for a PR that needs one more pass [#213](https://github.com/avi2d/orc/pull/213)
- **run:** let the decider read the owner's rules and never have the last word [#211](https://github.com/avi2d/orc/pull/211)
- **herdr-app:** open orc chat in a cmd-k drawer with Raw and Turns views [#207](https://github.com/avi2d/orc/pull/207)
- **run:** report task waiting reason and PR state in backlog JSON [#210](https://github.com/avi2d/orc/pull/210)
- **run:** add --session file to orc chat [#206](https://github.com/avi2d/orc/pull/206)
- **run:** add decision backlog kind for captain-answered questions [#205](https://github.com/avi2d/orc/pull/205)
- **run:** list queued backlog tasks in orc runs JSON [#204](https://github.com/avi2d/orc/pull/204)

### Fixes

- **run:** treat unread PR state as null so closed tasks land in Done [#212](https://github.com/avi2d/orc/pull/212)
- **herdr-app:** start the scratch App with herdr-core found and no focus taken [#208](https://github.com/avi2d/orc/pull/208)

## 0.15.0

Released 2026-11-14.

### Features

- **run:** let a worker ask the captain mid-run with orc_ask [#202](https://github.com/avi2d/orc/pull/202)
- **run:** let the chat set a task priority [#201](https://github.com/avi2d/orc/pull/201)
- **run:** keep tasks with no priority from starting [#199](https://github.com/avi2d/orc/pull/199)
- **run:** include other machines' runs in orc runs --json [#200](https://github.com/avi2d/orc/pull/200)
- **run:** make orc help human friendly [#195](https://github.com/avi2d/orc/pull/195)
- **run:** add state and currentStep to orc runs JSON [#198](https://github.com/avi2d/orc/pull/198)
- **run:** record task, machine, worktree, model and thinking in run history and JSON [#196](https://github.com/avi2d/orc/pull/196)
- **run:** add backlog thread ordered task conversation [#194](https://github.com/avi2d/orc/pull/194)
- **run:** add task priority that orders the beat [#191](https://github.com/avi2d/orc/pull/191)
- **run:** add orc backlog drop to close unwanted new tasks [#192](https://github.com/avi2d/orc/pull/192)
- **run:** add orc backlog origin to record a legacy parked task's run [#193](https://github.com/avi2d/orc/pull/193)
- **run:** add orc backlog edit to replace a new task's text [#188](https://github.com/avi2d/orc/pull/188)
- **herdr-app:** show subscriptions and machines on the Resources tab [#190](https://github.com/avi2d/orc/pull/190)
- **herdr-app:** show backlog lanes on the Board tab [#189](https://github.com/avi2d/orc/pull/189)
- **run:** add orc backlog note command [#186](https://github.com/avi2d/orc/pull/186)
- **run:** record the time a hold is placed and keep it in hold_history [#183](https://github.com/avi2d/orc/pull/183)
- **herdr-app:** show runs, steps, and step output in the Agents tab [#182](https://github.com/avi2d/orc/pull/182)

### Fixes

- **run:** stream check output into the evidence file as it prints [#184](https://github.com/avi2d/orc/pull/184)
- **ci:** run mutation workflow only on manual start [#187](https://github.com/avi2d/orc/pull/187)
- **run:** keep resumed step logs on original evidence and label rails by run id [#185](https://github.com/avi2d/orc/pull/185)
- **run:** build Herdr App bundle during orc app install [#179](https://github.com/avi2d/orc/pull/179)

## 0.14.1

Released 2026-11-13.

### Fixes

- **run:** resume parked runs in place, gate ship merges, and allow re-hold [#180](https://github.com/avi2d/orc/pull/180)

## 0.14.0

Released 2026-11-13.

### Features

- **run:** ask on a repeated failing command and pause a looping run [#177](https://github.com/avi2d/orc/pull/177)
- **run:** split an overflowing child into siblings under its parent [#147](https://github.com/avi2d/orc/pull/147)
- **run:** apply worker split proposal and start children [#144](https://github.com/avi2d/orc/pull/144)

### Fixes

- **run:** decide heavy stand in calls in TypeScript with fail open classifier [#146](https://github.com/avi2d/orc/pull/146)

## 0.13.0

Released 2026-11-11.

### Features

- **herdr-app:** add orc layout with board, resources and agents tabs [#140](https://github.com/avi2d/orc/pull/140)
- **dispatch:** show the beat's wait reasons in the dash [#134](https://github.com/avi2d/orc/pull/134)
- **run:** propose splits from over-budget workers [#133](https://github.com/avi2d/orc/pull/133)
- **run:** select Claude login by dispatch quota [#130](https://github.com/avi2d/orc/pull/130)
- **run:** expose backlog wait reasons in JSON [#129](https://github.com/avi2d/orc/pull/129)
- decider answers routine review questions and escalates the rest [#127](https://github.com/avi2d/orc/pull/127)
- **run:** split over budget requests into vertical slice children at intake [#126](https://github.com/avi2d/orc/pull/126)
- **dashboard:** show the attention queue by default [#125](https://github.com/avi2d/orc/pull/125)
- **run:** route run, check, merge, and wait events into attention queue [#124](https://github.com/avi2d/orc/pull/124)
- **attention:** show open queue items oldest first [#123](https://github.com/avi2d/orc/pull/123)
- **run:** add orc attention queue for review questions [#122](https://github.com/avi2d/orc/pull/122)
- **run:** parent tasks that wait for children and close on a final check [#121](https://github.com/avi2d/orc/pull/121)

### Fixes

- **run:** name the decider in a parked task's waits line [#142](https://github.com/avi2d/orc/pull/142)
- **run:** reopen withdrawn overdue waits with current hold text [#141](https://github.com/avi2d/orc/pull/141)
- **run:** reopen withdrawn review questions and label decider owned parked questions [#139](https://github.com/avi2d/orc/pull/139)
- **run:** keep heavy wrappers from calling themselves [#136](https://github.com/avi2d/orc/pull/136)
- **run:** skip decider-owned questions in chat and beat asking line [#132](https://github.com/avi2d/orc/pull/132)
- **run:** preserve host runtime directory so checks reach pueue [#128](https://github.com/avi2d/orc/pull/128)

## 0.12.0

Released 2026-11-10.

### Features

- **run:** route heavy stand-ins through an external queue command [#119](https://github.com/avi2d/orc/pull/119)

## 0.11.0

Released 2026-11-10.

### Breaking changes

- rename the dashboard from tui-dash to orc-dash [#108](https://github.com/avi2d/orc/pull/108)

### Features

- spread heavy queues across machines [#116](https://github.com/avi2d/orc/pull/116)
- **run:** queue heavy shell calls through one slot per machine [#114](https://github.com/avi2d/orc/pull/114)
- read any Claude credentials file and treat herdr as optional [#109](https://github.com/avi2d/orc/pull/109)
- **run:** record gate refusals and count them in orc refusals [#107](https://github.com/avi2d/orc/pull/107)

### Fixes

- correct heavy line docs, not-setup detection, and minutes formatting [#117](https://github.com/avi2d/orc/pull/117)
- drop stale smol-toml advisory acknowledgements [#113](https://github.com/avi2d/orc/pull/113)

## 0.10.0

Released 2026-11-08.

### Features

- **run:** stop started tasks and close runs the runner lost [#101](https://github.com/avi2d/orc/pull/101)
- **alerts:** remove nightly alert rule [#99](https://github.com/avi2d/orc/pull/99)
- **run:** drop sandcastle, run each task in its own git worktree [#98](https://github.com/avi2d/orc/pull/98)
- **run:** pause on review questions instead of failing the task [#94](https://github.com/avi2d/orc/pull/94)
- **test-fast:** cap workers by base plus increment past a reserve [#95](https://github.com/avi2d/orc/pull/95)
- **test-fast:** cap workers by available memory [#93](https://github.com/avi2d/orc/pull/93)
- **dispatch:** backlog depend, missing-backlog notice, 45-min idle limit, test home [#91](https://github.com/avi2d/orc/pull/91)

### Fixes

- **run:** separate same named task copies and correct nested worktree excludes [#100](https://github.com/avi2d/orc/pull/100)
- **run:** keep and relay every answer of a parked wait [#96](https://github.com/avi2d/orc/pull/96)
- **dispatch:** number backlog task ids per project [#90](https://github.com/avi2d/orc/pull/90)
- **run:** apply orchestrator provider env to chat Pi [#85](https://github.com/avi2d/orc/pull/85)

## 0.9.0

Released 2026-11-04.

### Features

- **run:** follow upstream contributions with scout tasks on change [#78](https://github.com/avi2d/orc/pull/78)
- **run:** per-project instructions files for runs and chat [#77](https://github.com/avi2d/orc/pull/77)
- **run:** open decision boards for held and parked tasks from chat [#76](https://github.com/avi2d/orc/pull/76)
- **run:** post alerts and task events in chat [#75](https://github.com/avi2d/orc/pull/75)
- **run:** fast-forward the default branch before each run; contribution scout split out [#74](https://github.com/avi2d/orc/pull/74)

### Fixes

- **dashboard:** check geometry at 80-240 columns, fix lone words and 7d fab… cut [#83](https://github.com/avi2d/orc/pull/83)
- **run:** watch each upstream contribution once regardless of URL spelling [#79](https://github.com/avi2d/orc/pull/79)
- **deps:** override minimatch to 11.0.3 and qs to 6.16.1 [#73](https://github.com/avi2d/orc/pull/73)

## 0.8.0

Released 2026-11-02.

### Features

- **run:** flag stalled runs and refuse starts on overloaded machines [#71](https://github.com/avi2d/orc/pull/71)
- **run:** add orc merge for task PRs on captain word or yolo green [#70](https://github.com/avi2d/orc/pull/70)
- **run:** per-project delivery modes with direct-PR [#69](https://github.com/avi2d/orc/pull/69)
- **run:** add scout and task kinds that end in a report [#68](https://github.com/avi2d/orc/pull/68)

## 0.7.0

Released 2026-11-02.

### Features

- **run:** park a run on open questions and resume it on the answer [#66](https://github.com/avi2d/orc/pull/66)
- **run:** hold backlog tasks for captain decision until answered [#65](https://github.com/avi2d/orc/pull/65)
- **run:** load orchestrator rules in orc chat [#64](https://github.com/avi2d/orc/pull/64)

### Fixes

- **run:** post every unposted closed task once across chat restarts [#62](https://github.com/avi2d/orc/pull/62)
- **run:** print usage for --help after any subcommand [#59](https://github.com/avi2d/orc/pull/59)

## 0.6.0

Released 2026-11-02.

### Features

- **run:** post closed chat tasks back into orc chat with outcome and PR [#55](https://github.com/avi2d/orc/pull/55)
- **run:** add orc chat on the orchestrator model with backlog tools [#54](https://github.com/avi2d/orc/pull/54)
- **dispatch:** read the task for orc backlog add from stdin on - [#53](https://github.com/avi2d/orc/pull/53)
- **run:** keep the run PR link on the closed task [#52](https://github.com/avi2d/orc/pull/52)

### Fixes

- **quota:** show message when no provider is set up [#57](https://github.com/avi2d/orc/pull/57)
- **ledger:** pass each message to the classifier on stdin, not in argv [#51](https://github.com/avi2d/orc/pull/51)
- **lint:** put the real bun and node ahead of mise shims on the lint PATH [#50](https://github.com/avi2d/orc/pull/50)
- **run:** name the fault in an unread quota document [#48](https://github.com/avi2d/orc/pull/48)

## 0.5.0

Released 2026-10-31.

### Features

- **run:** run Pi on a provider its configured Pi packages bring [#43](https://github.com/avi2d/orc/pull/43)

### Fixes

- **tasks:** read the remote machine's pipelines in printed views [#46](https://github.com/avi2d/orc/pull/46)
- make lint and test checks pass on Mac [#45](https://github.com/avi2d/orc/pull/45)
- **run:** skip stdin read on runner result without a label [#44](https://github.com/avi2d/orc/pull/44)

## 0.4.0

Released 2026-10-30.

### Features

- **run:** warn and hand over on long Pi sessions [#40](https://github.com/avi2d/orc/pull/40)
- **dispatch:** add queue panel for machines, runs and waiting tasks [#39](https://github.com/avi2d/orc/pull/39)
- **dispatch:** hand runs a rolling token from the dispatching machine [#38](https://github.com/avi2d/orc/pull/38)
- move tui-dash dashboard packages into the orc workspace [#32](https://github.com/avi2d/orc/pull/32)
- **run:** configure providers, models, and quota via config [#37](https://github.com/avi2d/orc/pull/37)
- **run:** record the sandbox kind in run history and resume from it [#35](https://github.com/avi2d/orc/pull/35)
- **run:** run Pi on a Claude model with a caller-named token file [#31](https://github.com/avi2d/orc/pull/31)
- **run:** name the reviewer that served each run [#29](https://github.com/avi2d/orc/pull/29)
- **run:** add --sandbox none for host runs without nono [#24](https://github.com/avi2d/orc/pull/24)
- feed the private list into the secrets gate on every change [#25](https://github.com/avi2d/orc/pull/25)
- **dispatch:** run tasks through pueue so runs outlive the dispatcher [#28](https://github.com/avi2d/orc/pull/28)
- **dispatch:** add backlog and beat that starts each task once [#27](https://github.com/avi2d/orc/pull/27)
- **run:** write 150k token compaction mark into each run's Pi folder [#26](https://github.com/avi2d/orc/pull/26)
- **run:** move orc command into scoped workspace package [#21](https://github.com/avi2d/orc/pull/21)
- install and run orc without firstmate tooling [#17](https://github.com/avi2d/orc/pull/17)
- publish to npm under MIT with ORC_HOME and configurable refuse markers [#16](https://github.com/avi2d/orc/pull/16)

### Fixes

- **run:** close finished runs on beat and scope pueue labels to home [#41](https://github.com/avi2d/orc/pull/41)

## 0.3.0

Released 2026-10-23.

### Features

- **no-mistakes:** per-kind --allow word and --answer for open questions [#13](https://github.com/avi2d/orc/pull/13)
- add orc score command for rating run steps [#12](https://github.com/avi2d/orc/pull/12)

### Fixes

- drop unreadable macOS certificate grant from nono profile [#14](https://github.com/avi2d/orc/pull/14)

## 0.2.0

Released 2026-10-21.

### Features

- resume runs by branch with Pi session and no-mistakes reattach [#9](https://github.com/avi2d/orc/pull/9)
- write the run report and add orc runs and orc show [#7](https://github.com/avi2d/orc/pull/7)
- hand the branch to no-mistakes and record the PR [#6](https://github.com/avi2d/orc/pull/6)
- run project checks and up to three fix attempts [#5](https://github.com/avi2d/orc/pull/5)
- add agent files and orc run through the agent step [#4](https://github.com/avi2d/orc/pull/4)
- add the ~/.orc run history and orc runs command [#3](https://github.com/avi2d/orc/pull/3)
- add a Sandcastle sandbox provider that runs commands in nono [#2](https://github.com/avi2d/orc/pull/2)

### Fixes

- resume interrupted runs from live sessions with atomic history publish [#11](https://github.com/avi2d/orc/pull/11)
- let host git pass the gate keys no-mistakes writes [#8](https://github.com/avi2d/orc/pull/8)

## 0.1.0

Released 2026-10-18.

### Features

- scaffold orc with the checks kit and an orc --version command [#1](https://github.com/avi2d/orc/pull/1)
