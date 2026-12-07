// "Constellate Setup" — Jira admin page (UI Kit). Every button calls an idempotent resolver step and
// shows per-step results. Long work (loading demo data, removing it) is split into many small
// resolver calls so no single Forge invocation exceeds its time limit; a progress bar tracks them.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Stack,
  Inline,
  Heading,
  Text,
  Strong,
  Button,
  LoadingButton,
  SectionMessage,
  Lozenge,
  Textfield,
  Label,
  ProgressBar,
  DynamicTable,
  List,
  ListItem,
  Spinner,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const LEVEL = {
  ok: { appearance: 'success', text: 'OK' },
  warn: { appearance: 'moved', text: 'WARN' },
  error: { appearance: 'removed', text: 'ERROR' },
  info: { appearance: 'default', text: 'INFO' },
};

const STAGE_LABEL = {
  new_referral: 'New referral',
  missing_teacher_form: 'Missing teacher form',
  scoring_pending: 'Ready to assign to the agent',
  needs_review: 'Needs clinician review',
  complete: 'Review complete',
};

/** A list of { level, text } result lines. */
const Results = ({ lines }) => {
  if (!lines?.length) return null;
  return (
    <Stack space="space.050">
      {lines.map((l, i) => (
        <Inline key={i} space="space.100" alignBlock="center">
          <Lozenge appearance={(LEVEL[l.level] || LEVEL.info).appearance}>{(LEVEL[l.level] || LEVEL.info).text}</Lozenge>
          <Text>{l.text}</Text>
        </Inline>
      ))}
    </Stack>
  );
};

const Checklist = ({ title, items }) => {
  if (!items?.length) return null;
  return (
    <SectionMessage appearance="warning" title={title}>
      <List type="ordered">
        {items.map((t, i) => (
          <ListItem key={i}>{t}</ListItem>
        ))}
      </List>
    </SectionMessage>
  );
};

// Design tokens only (xcss); see docs/review-ui.md "Visual design".
const pageStyle = xcss({ padding: 'space.400', maxWidth: '1100px' });
const heroStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.large',
  padding: 'space.400',
});
const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  boxShadow: 'elevation.shadow.raised',
  padding: 'space.300',
});
const readyCardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border.success',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  boxShadow: 'elevation.shadow.raised',
  padding: 'space.300',
});

const Card = ({ children }) => <Box xcss={cardStyle}>{children}</Box>;

/** One setup step, rendered like a stepper card: title + state lozenge, description, then controls. */
const StepCard = ({ title, description, state, ready, children }) => (
  <Box xcss={ready ? readyCardStyle : cardStyle}>
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Heading as="h3" size="small">{title}</Heading>
        {state || null}
      </Inline>
      <Text color="color.text.subtle">{description}</Text>
      {children}
    </Stack>
  </Box>
);

const yes = (b, okText = 'Ready', noText = 'Not set up') => (
  <Lozenge appearance={b ? 'success' : 'moved'}>{b ? okText : noText}</Lozenge>
);

const App = () => {
  const [status, setStatus] = useState(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [busy, setBusy] = useState(null);
  const [results, setResults] = useState({});
  const [projectKey, setProjectKey] = useState('');
  const [spaceKey, setSpaceKey] = useState('');
  const [progress, setProgress] = useState(null);

  const refresh = async () => {
    setLoadingStatus(true);
    try {
      const r = await invoke('getStatus');
      if (r?.status) {
        setStatus(r.status);
        setProjectKey((k) => k || r.status.project.key);
        setSpaceKey((k) => k || r.status.confluence.spaceKey || 'CNST');
      } else if (r?.lines) {
        setResults((p) => ({ ...p, status: r.lines }));
      }
    } finally {
      setLoadingStatus(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  /** Run a single-call step and store its result lines. */
  const runStep = async (key, fn, payload) => {
    setBusy(key);
    setResults((p) => ({ ...p, [key]: [] }));
    try {
      const r = await invoke(fn, payload || {});
      setResults((p) => ({ ...p, [key]: r?.lines || [{ level: 'error', text: 'No response' }] }));
    } catch (e) {
      setResults((p) => ({ ...p, [key]: [{ level: 'error', text: String(e?.message || e) }] }));
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const append = (key, lines) => setResults((p) => ({ ...p, [key]: [...(p[key] || []), ...(lines || [])] }));

  const loadDemoData = async () => {
    setBusy('seed');
    setResults((p) => ({ ...p, seed: [] }));
    try {
      const plan = await invoke('seedPlan');
      if (plan?.problems?.length) append('seed', plan.problems.map((t) => ({ level: 'warn', text: t })));
      const steps = plan?.steps || [];
      setProgress(0);
      for (let i = 0; i < steps.length; i++) {
        let r;
        let tries = 0;
        do {
          r = await invoke('seedStep', { index: i });
          append('seed', r?.lines);
          tries++;
        } while (r?.again && tries < 5);
        setProgress((i + 1) / steps.length);
        if (!r?.ok) {
          append('seed', [{ level: 'error', text: 'Stopped. Fix the problem above and press the button again — finished steps are skipped.' }]);
          break;
        }
      }
    } catch (e) {
      append('seed', [{ level: 'error', text: String(e?.message || e) }]);
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const addRecallTrials = async () => {
    setBusy('recall');
    setResults((p) => ({ ...p, recall: [] }));
    try {
      const plan = await invoke('recallPlan');
      const n = plan?.steps || 0;
      for (let i = 0; i < n; i++) {
        const r = await invoke('recallStep', { index: i });
        append('recall', r?.lines);
        if (!r?.ok) {
          append('recall', [{ level: 'error', text: 'Stopped. Fix the problem above and press the button again — finished cases are skipped.' }]);
          break;
        }
      }
    } catch (e) {
      append('recall', [{ level: 'error', text: String(e?.message || e) }]);
    } finally {
      setBusy(null);
    }
  };

  const removeDemoData = async () => {
    setBusy('remove');
    setResults((p) => ({ ...p, remove: [] }));
    setProgress(null);
    try {
      for (let i = 0; i < 40; i++) {
        const r = await invoke('removeStep');
        append('remove', r?.lines);
        if (!r?.ok || r?.done) break;
      }
    } catch (e) {
      append('remove', [{ level: 'error', text: String(e?.message || e) }]);
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const s = status;
  const loadedCount = s?.seed?.loaded?.filter((c) => c.finished).length || 0;
  const planned = s?.seed?.plannedCases?.length || 8;

  // Per-step readiness (display only; mirrors the status table below).
  const ready = s
    ? {
        project: !!(s.project.exists && s.project.configured),
        statuses: !!(s.statuses.checked && !s.statuses.missing.length),
        jsm: !!s.jsm.automated,
        confluence: !!s.confluence.available,
        seed: loadedCount === planned,
      }
    : null;
  const requiredDone = ready ? [ready.project, ready.statuses, ready.seed].filter(Boolean).length : 0;
  const stepState = (key, okText, noText) => (ready ? yes(ready[key], okText, noText) : null);

  const statusRows = s
    ? [
        {
          key: 'project',
          cells: [
            { key: 'a', content: <Strong>Jira project</Strong> },
            { key: 'b', content: yes(s.project.exists && s.project.configured) },
            {
              key: 'c',
              content: (
                <Text>
                  {s.project.exists
                    ? `${s.project.key} "${s.project.name}"${s.project.style ? ` (${s.project.style})` : ''}${s.project.issueTypes ? ` · ${s.project.issueTypes.task} + ${s.project.issueTypes.subtask}` : ''}`
                    : `${s.project.key} does not exist yet`}
                </Text>
              ),
            },
          ],
        },
        {
          key: 'statuses',
          cells: [
            { key: 'a', content: <Strong>Workflow statuses</Strong> },
            { key: 'b', content: yes(s.statuses.checked && !s.statuses.missing.length, 'Ready', 'Fallback') },
            {
              key: 'c',
              content: (
                <Text>
                  {s.statuses.missing.length
                    ? `Missing: ${s.statuses.missing.join(', ')} — the app uses fallback statuses meanwhile`
                    : `${s.statuses.present.join(', ')} available`}
                </Text>
              ),
            },
          ],
        },
        {
          key: 'jsm',
          cells: [
            { key: 'a', content: <Strong>JSM referral intake</Strong> },
            { key: 'b', content: yes(!!s.jsm.automated, 'Ready', 'Optional') },
            { key: 'c', content: <Text>{s.jsm.projectKey ? `${s.jsm.projectKey} · request type "${s.jsm.requestTypeName}"${s.jsm.requestTypeId ? '' : ' (missing)'}` : 'Not configured'}</Text> },
          ],
        },
        {
          key: 'confluence',
          cells: [
            { key: 'a', content: <Strong>Confluence space</Strong> },
            { key: 'b', content: yes(!!s.confluence.available, 'Ready', 'Optional') },
            { key: 'c', content: <Text>{s.confluence.spaceKey ? `Space key ${s.confluence.spaceKey}${s.confluence.available ? '' : ' (not reachable — briefs fall back to Jira comments)'}` : 'Not configured'}</Text> },
          ],
        },
        {
          key: 'seed',
          cells: [
            { key: 'a', content: <Strong>Synthetic demo data</Strong> },
            { key: 'b', content: yes(loadedCount === planned, 'Loaded', loadedCount ? 'Partial' : 'Not loaded') },
            {
              key: 'c',
              content: (
                <Text>
                  {`${loadedCount}/${planned} cases · drafts from the ${s.seed.engine === 'engine' ? 'Constellate scoring engine' : 'fixture engine'}`}
                </Text>
              ),
            },
          ],
        },
      ]
    : [];

  const caseRows = (s?.seed?.plannedCases || []).map((c) => {
    const loaded = (s.seed.loaded || []).find((x) => x.childRef === c.childRef);
    return {
      key: c.childRef,
      cells: [
        { key: 'ref', content: <Text>{c.childRef}</Text> },
        { key: 'stage', content: <Text>{STAGE_LABEL[c.stage] || c.stage}</Text> },
        { key: 'case', content: <Text>{loaded?.caseKey || '—'}</Text> },
        { key: 'score', content: <Text>{loaded?.scoreKey ? `Score: Complex Figure — ${loaded.scoreKey}` : '—'}</Text> },
        { key: 'state', content: loaded ? yes(loaded.finished, 'Loaded', 'Partial') : <Lozenge>Not loaded</Lozenge> },
      ],
    };
  });

  return (
    <Box xcss={pageStyle}>
      <Stack space="space.300">
        <Box xcss={heroStyle}>
          <Stack space="space.200">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance="discovery" isBold>Synthetic</Lozenge>
              <Text size="small" weight="medium" color="color.text.subtle">Constellate · Admin</Text>
            </Inline>
            <Heading as="h1" size="xxlarge">Constellate Setup</Heading>
            <Text color="color.text.subtle">
              Prepare a Jira site for the demo: project, workflow statuses, optional referral intake and Confluence space, then the
              synthetic demo data.
            </Text>
            {ready ? (
              <Stack space="space.100">
                <Inline spread="space-between" alignBlock="center">
                  <Text size="small" weight="medium">{`${requiredDone} of 3 required steps ready`}</Text>
                  <Text size="small" color="color.text.subtlest">Steps 3 and 4 are optional</Text>
                </Inline>
                <ProgressBar value={requiredDone / 3} appearance={requiredDone === 3 ? 'success' : 'default'} ariaLabel={`${requiredDone} of 3 required setup steps ready`} />
              </Stack>
            ) : null}
          </Stack>
        </Box>
        <SectionMessage appearance="information" title="Synthetic data only">
          <Text>
            {s?.syntheticNotice ||
              'Synthetic demo only. Every case uses a pseudonymous SYN- reference and is labelled "synthetic". No real people or clinical records.'}
          </Text>
          <Text>Constellate produces draft scores for clinician review. The clinician always makes the final scoring decision.</Text>
        </SectionMessage>

        <Card>
          <Stack space="space.150">
            <Inline space="space.200" alignBlock="center">
              <Heading as="h2" size="medium">Status</Heading>
              <Button appearance="subtle" onClick={refresh} isDisabled={loadingStatus}>
                Refresh
              </Button>
              {loadingStatus && <Spinner size="small" />}
            </Inline>
            {s && (
              <DynamicTable
                head={{ cells: [{ key: 'a', content: 'Component' }, { key: 'b', content: 'State' }, { key: 'c', content: 'Details' }] }}
                rows={statusRows}
              />
            )}
            <Results lines={results.status} />
            {s?.warnings?.length > 0 && (
              <SectionMessage appearance="warning" title="Recorded setup warnings">
                <List type="unordered">
                  {s.warnings.map((w, i) => (
                    <ListItem key={i}>{w}</ListItem>
                  ))}
                </List>
              </SectionMessage>
            )}
          </Stack>
        </Card>

        <Stack space="space.050">
          <Heading as="h2" size="medium">Setup steps</Heading>
          <Text color="color.text.subtle">Run the steps in order. Each step is safe to run again: it checks what exists and only adds what is missing.</Text>
        </Stack>

        <StepCard
          title="1. Create / verify project"
          state={stepState('project')}
          ready={ready?.project}
          description='Creates the Jira project "Constellate Evaluations (Synthetic)" (needs Jira admin), or adopts an existing project with this key. Stores the key for the whole app.'
        >
          <Label labelFor="projectKey">Project key</Label>
          <Textfield id="projectKey" name="projectKey" value={projectKey} onChange={(e) => setProjectKey(String(e.target.value || '').toUpperCase())} />
          <Inline>
            <LoadingButton appearance="primary" isLoading={busy === 'project'} isDisabled={!!busy && busy !== 'project'} onClick={() => runStep('project', 'createProject', { projectKey })}>
              Create / verify project
            </LoadingButton>
          </Inline>
          <Results lines={results.project} />
        </StepCard>

        <StepCard
          title="2. Create workflow statuses"
          state={stepState('statuses', 'Ready', 'Fallback')}
          ready={ready?.statuses}
          description='Adds "Needs Clinician Review" and "Scored" to the project workflow with "any status → here" transitions. If Jira will not allow it, a manual checklist appears; the app keeps working with fallback statuses.'
        >
          <Inline>
            <LoadingButton isLoading={busy === 'statuses'} isDisabled={!!busy && busy !== 'statuses'} onClick={() => runStep('statuses', 'createStatuses')}>
              Create workflow statuses
            </LoadingButton>
          </Inline>
          <Results lines={results.statuses} />
          <Checklist title="Manual checklist: workflow statuses" items={s?.statuses?.checklist} />
        </StepCard>

        <StepCard
          title="3. Create referral intake (JSM) — optional"
          state={stepState('jsm', 'Ready', 'Optional')}
          ready={ready?.jsm}
          description='Best effort: creates the service space "Constellate Referrals" and the request type "Evaluation referral". Not needed for the demo path.'
        >
          <Inline>
            <LoadingButton isLoading={busy === 'jsm'} isDisabled={!!busy && busy !== 'jsm'} onClick={() => runStep('jsm', 'createJsm')}>
              Create referral intake (JSM)
            </LoadingButton>
          </Inline>
          <Results lines={results.jsm} />
          <Checklist title="Manual checklist: JSM referral intake" items={s?.jsm?.checklist} />
        </StepCard>

        <StepCard
          title="4. Confluence space — optional"
          state={stepState('confluence', 'Ready', 'Optional')}
          ready={ready?.confluence}
          description="Where pre-assessment briefs are published. Needs the app installed on Confluence too; otherwise briefs are posted as Jira comments."
        >
          <Label labelFor="spaceKey">Confluence space key</Label>
          <Textfield id="spaceKey" name="spaceKey" value={spaceKey} onChange={(e) => setSpaceKey(String(e.target.value || ''))} />
          <Inline>
            <LoadingButton isLoading={busy === 'confluence'} isDisabled={!!busy && busy !== 'confluence'} onClick={() => runStep('confluence', 'setupConfluence', { spaceKey })}>
              Save / create Confluence space
            </LoadingButton>
          </Inline>
          <Results lines={results.confluence} />
          <Checklist title="Manual checklist: Confluence" items={s?.confluence?.checklist} />
        </StepCard>

        <StepCard
          title="5. Load synthetic demo data"
          state={ready ? yes(ready.seed, 'Loaded', loadedCount ? 'Partial' : 'Not loaded') : null}
          ready={ready?.seed}
          description="Creates 8 synthetic cases (SYN-0001 … SYN-0008) at different stages: new referral, missing teacher form, two drawings ready to assign to the Constellate Scoring Agent, two drafts waiting for clinician review, and two completed reviews for the agreement dashboard."
        >
          <Inline space="space.100">
            <LoadingButton appearance="primary" isLoading={busy === 'seed'} isDisabled={!!busy && busy !== 'seed'} onClick={loadDemoData}>
              Load synthetic demo data
            </LoadingButton>
            <LoadingButton appearance="danger" isLoading={busy === 'remove'} isDisabled={!!busy && busy !== 'remove'} onClick={removeDemoData}>
              Remove demo data
            </LoadingButton>
          </Inline>
          {busy === 'seed' && progress !== null && <ProgressBar value={progress} ariaLabel="Loading synthetic demo data" />}
          <Results lines={results.seed} />
          <Results lines={results.remove} />
          {caseRows.length > 0 && (
            <DynamicTable
              caption="Synthetic cases"
              head={{
                cells: [
                  { key: 'ref', content: 'Ref' },
                  { key: 'stage', content: 'Stage' },
                  { key: 'case', content: 'Case' },
                  { key: 'score', content: 'Scoring item' },
                  { key: 'state', content: 'State' },
                ],
              }}
              rows={caseRows}
            />
          )}
          <Text>
            "Remove demo data" deletes only work items labelled synthetic in the configured project, plus the seeded review records.
          </Text>
        </StepCard>

        <StepCard
          title="6. Optional: add recall trials"
          description="For the demo cases with a copy drawing, adds “Score: Immediate Recall” and “Score: Delayed Recall” work items with the same synthetic child's drawings from memory. Assign them to the Constellate Scoring Agent; the review panel then shows the recall profile (copy vs immediate vs delayed). Run step 5 first."
        >
          <Inline space="space.100">
            <LoadingButton isLoading={busy === 'recall'} isDisabled={!!busy && busy !== 'recall'} onClick={addRecallTrials}>
              Add recall trials
            </LoadingButton>
          </Inline>
          <Results lines={results.recall} />
        </StepCard>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
