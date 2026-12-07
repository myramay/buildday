// Constellate — Scoring Agreement (jira:globalPage, UI Kit, render: native).
// Agent-vs-clinician agreement computed only from stored review records (contracts §5).
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  BarChart,
  Box,
  Button,
  DonutChart,
  DynamicTable,
  EmptyState,
  Heading,
  HorizontalBarChart,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Toggle,
  Label,
  LineChart,
  LoadingButton,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { MAX_TOTAL } from '../../shared/constants.js';
import { CHECK_FIRST, formatDuration, formatNumber, formatPct, formatSigned } from '../../review/metrics.js';
import { formatScore } from '../../review/logic.js';

// Design tokens only (xcss); see docs/review-ui.md "Visual design".
const pageStyle = xcss({ padding: 'space.400', maxWidth: '1200px' });
const heroStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.large',
  padding: 'space.400',
});
const tileStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  boxShadow: 'elevation.shadow.raised',
  padding: 'space.250',
  minWidth: '200px',
  flexGrow: '1',
});
const miniTileStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.medium',
  padding: 'space.200',
  minWidth: '200px',
  flexGrow: '1',
});
const panelStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  boxShadow: 'elevation.shadow.raised',
  padding: 'space.300',
});
const halfStyle = xcss({ minWidth: '320px', flexGrow: '1' });
const tabPanelStyle = xcss({ paddingBlockStart: 'space.200', width: '100%' });

const DECISION = {
  accepted_unchanged: { text: 'Accepted unchanged', appearance: 'success' },
  accepted_with_adjustments: { text: 'Adjusted', appearance: 'inprogress' },
  rejected: { text: 'Draft rejected', appearance: 'removed' },
};

const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const Kpi = ({ label, value, hint, progress, small }) => (
  <Box xcss={small ? miniTileStyle : tileStyle}>
    <Stack space="space.100">
      <Text size="small" weight="medium" color="color.text.subtlest">{label}</Text>
      <Heading size={small ? 'medium' : 'xlarge'} as="span">{value}</Heading>
      {typeof progress === 'number' ? (
        <ProgressBar value={Math.max(0, Math.min(1, progress))} appearance="success" ariaLabel={`${label}: ${value}`} />
      ) : null}
      {hint ? <Text size="small" color="color.text.subtle">{hint}</Text> : null}
    </Stack>
  </Box>
);

const SourceLozenge = ({ source }) =>
  source === 'seed' ? <Lozenge appearance="discovery">Synthetic seed</Lozenge> : <Lozenge appearance="default">Agent run</Lozenge>;

const Section = ({ title, description, after, children }) => (
  <Box xcss={panelStyle}>
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="start" shouldWrap>
        <Stack space="space.050">
          <Heading size="small" as="h2">{title}</Heading>
          {description ? <Text size="small" color="color.text.subtle">{description}</Text> : null}
        </Stack>
        {after || null}
      </Inline>
      {children}
    </Stack>
  </Box>
);

const Dashboard = ({ m }) => {
  const chartData = m.elements.map((e) => ({ element: e.element_id, pct: Math.round((e.pctAcceptedUnchanged ?? 0) * 100) }));
  const adjustedMost = m.adjustedMost || [];
  const adjustedData = adjustedMost.map((e) => ({ element: `${e.element_id} ${e.name}`, pct: Math.round((e.pctChanged ?? 0) * 100) }));
  const flagged = adjustedMost.filter((e) => e.checkFirst);
  const dc = m.decisionCounts || {};
  const decisionData = [
    { type: 'accepted_unchanged', label: 'Accepted unchanged', value: dc.accepted_unchanged || 0 },
    { type: 'accepted_with_adjustments', label: 'Adjusted', value: dc.accepted_with_adjustments || 0 },
    { type: 'rejected', label: 'Draft rejected', value: dc.rejected || 0 },
  ].filter((d) => d.value > 0);

  const hardestRows = m.hardestElements.map((e) => ({
    key: e.element_id,
    cells: [
      { key: 'element', content: <Text weight="medium">{`${e.element_id} ${e.name}`}</Text> },
      { key: 'pct', content: formatPct(e.pctAcceptedUnchanged) },
      { key: 'adj', content: formatNumber(e.meanAbsAdjustment) },
      { key: 'n', content: String(e.reviewed) },
    ],
  }));

  const recentRows = m.recent.map((r) => {
    const d = DECISION[r.decision] || { text: r.decision, appearance: 'default' };
    return {
      key: `${r.issueKey}-${r.revision}`,
      cells: [
        { key: 'issue', content: <Link href={`/browse/${r.issueKey}`}>{r.issueKey}</Link> },
        { key: 'reviewed', content: fmtDate(r.reviewedAt) },
        { key: 'decision', content: <Lozenge appearance={d.appearance}>{d.text}</Lozenge> },
        { key: 'agreement', content: r.elementsUnchanged === null ? '—' : `${r.elementsUnchanged} / ${r.elementsTotal}` },
        { key: 'agent', content: formatScore(r.agentTotal) },
        { key: 'final', content: <Text weight="semibold">{formatScore(r.finalTotal)}</Text> },
        { key: 'source', content: <SourceLozenge source={r.source} /> },
      ],
    };
  });

  return (
    <Stack space="space.300">
      <Inline space="space.200" shouldWrap>
        <Kpi
          label="Elements accepted unchanged"
          value={formatPct(m.pctAcceptedUnchanged)}
          progress={m.pctAcceptedUnchanged}
          hint={`${m.elementsReviewed} element decisions`}
        />
        <Kpi label="Items scored" value={String(m.itemsScored)} hint={`${m.agentCount} agent runs · ${m.seedCount} synthetic seed`} />
        <Kpi label="Mean |adjustment|" value={formatNumber(m.meanAbsAdjustment)} hint="points per element (0–2 scale)" />
        <Kpi label="Final − agent total" value={formatSigned(m.meanTotalDelta)} hint={`mean, out of ${MAX_TOTAL}`} />
      </Inline>
      <Inline space="space.200" shouldWrap>
        <Kpi small label="Assignment → approval" value={formatDuration(m.avgAssignmentToApprovalMs)} hint="average turnaround" />
        <Kpi small label="Draft rejection rate" value={formatPct(m.draftRejectionRate)} hint={`${m.rejectedCount} of ${m.itemsScored} drafts`} />
      </Inline>

      <Tabs id="agreement-tabs">
        <TabList>
          <Tab>Overview</Tab>
          <Tab>By element</Tab>
          <Tab>Recent reviews</Tab>
          <Tab>Learning</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={tabPanelStyle}>
            <Stack space="space.300">
              <Inline space="space.300" shouldWrap>
                <Box xcss={halfStyle}>
                  <Section title="Clinician decisions" description="How each draft score ended, across all recorded reviews.">
                    {decisionData.length ? (
                      <DonutChart
                        data={decisionData}
                        colorAccessor="type"
                        labelAccessor="label"
                        valueAccessor="value"
                        height={280}
                        hideMenu
                        showBorder={false}
                      />
                    ) : (
                      <Text color="color.text.subtlest">No decisions yet.</Text>
                    )}
                  </Section>
                </Box>
                <Box xcss={halfStyle}>
                  <Section
                    title="Elements clinicians adjust most"
                    description="Share of reviews where the clinician adjusted or rejected the agent's element score. The same history drives “Check these first” in the review panel."
                    after={flagged.length ? <Badge appearance="warning" max={false}>{flagged.length}</Badge> : null}
                  >
                    {adjustedData.length ? (
                      <Stack space="space.150">
                        <HorizontalBarChart
                          data={adjustedData}
                          xAccessor="element"
                          yAccessor="pct"
                          height={Math.max(160, 40 * adjustedData.length + 60)}
                          title="Adjusted or rejected (%)"
                          hideMenu
                          showBorder={false}
                        />
                        {flagged.length ? (
                          <Inline space="space.100" alignBlock="center" shouldWrap>
                            <Text size="small" color="color.text.subtle">Flagged “Check first” in the panel:</Text>
                            {flagged.map((e) => (
                              <Lozenge key={e.element_id} appearance="moved">{`${e.element_id} ${e.name}`}</Lozenge>
                            ))}
                          </Inline>
                        ) : null}
                        <Text size="small" color="color.text.subtlest">
                          {`An element is flagged once it has ${CHECK_FIRST.minReviews}+ reviews and clinicians changed it in at least ${formatPct(CHECK_FIRST.minChangedRate)} of them.`}
                        </Text>
                      </Stack>
                    ) : (
                      <Text color="color.text.subtlest">Clinicians have accepted every element score so far.</Text>
                    )}
                  </Section>
                </Box>
              </Inline>
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabPanelStyle}>
            <Stack space="space.300">
              <Section
                title="Agreement by rubric element"
                description="Share of clinician decisions that accepted the agent's element score unchanged. Rejected drafts are excluded and counted in the rejection rate."
              >
                {chartData.length ? (
                  <BarChart data={chartData} xAccessor="element" yAccessor="pct" height={320} title="Accepted unchanged (%)" hideMenu showBorder={false} />
                ) : (
                  <Text color="color.text.subtlest">No element decisions yet — every review so far rejected the whole draft.</Text>
                )}
              </Section>

              <Section title="Hardest elements" description="Lowest agreement first; where clinicians most often change the agent's score.">
                  {hardestRows.length ? (
                    <DynamicTable
                      head={{
                        cells: [
                          { key: 'element', content: 'Element' },
                          { key: 'pct', content: 'Unchanged' },
                          { key: 'adj', content: 'Mean |adj.|' },
                          { key: 'n', content: 'Reviews' },
                        ],
                      }}
                      rows={hardestRows}
                      label="Hardest elements"
                    />
                  ) : (
                    <Text color="color.text.subtlest">Clinicians have accepted every element score so far.</Text>
                  )}
              </Section>
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabPanelStyle}>
            <Section title="Recent reviews" description="The latest clinician decisions. Open a work item to see the full review.">
              <DynamicTable
                head={{
                  cells: [
                    { key: 'issue', content: 'Work item' },
                    { key: 'reviewed', content: 'Reviewed' },
                    { key: 'decision', content: 'Decision' },
                    { key: 'agreement', content: 'Unchanged' },
                    { key: 'agent', content: 'Agent total' },
                    { key: 'final', content: 'Final total' },
                    { key: 'source', content: 'Source' },
                  ],
                }}
                rows={recentRows}
                rowsPerPage={10}
                label="Recent clinician reviews"
              />
            </Section>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabPanelStyle}>
            <LearningTab />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

// ---------- Learning tab: the agent retrains from clinician reviews ----------
const pctOrDash = (x) => (typeof x === 'number' ? `${Math.round(x * 100)}%` : '—');

const LearningTab = () => {
  const [res, setRes] = useState({ status: 'loading' });
  const [busy, setBusy] = useState(null); // 'retrain' | 'mode'
  const [flash, setFlash] = useState(null);

  const load = useCallback(async () => {
    try {
      const r = await invoke('getLearning');
      setRes(r?.ok ? { status: 'ok', l: r.learning } : { status: 'error', message: r?.error?.message });
    } catch (e) {
      setRes({ status: 'error', message: 'Could not reach Constellate.' });
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const retrainNow = async () => {
    setBusy('retrain');
    setFlash(null);
    try {
      const r = await invoke('retrainModel');
      if (r?.ok) {
        setRes({ status: 'ok', l: r.learning });
        setFlash({ appearance: r.activated ? 'success' : 'information', text: r.reason || 'Retrained.' });
      } else setFlash({ appearance: 'error', text: r?.error?.message || 'Retraining failed.' });
    } catch (e) {
      setFlash({ appearance: 'error', text: 'Retraining failed. Try again in a moment.' });
    }
    setBusy(null);
  };

  const switchMode = async (mode) => {
    setBusy('mode');
    setFlash(null);
    try {
      const r = await invoke('setScoringMode', { mode });
      if (r?.ok) {
        setRes((prev) => ({ status: 'ok', l: { ...r.learning, remote: prev.l?.remote } }));
        setFlash({
          appearance: 'information',
          text: mode === 'rules' ? 'The agent now scores with the rules only.' : 'The agent now uses its learned layer.',
        });
      } else setFlash({ appearance: 'error', text: r?.error?.message || 'Could not switch.' });
    } catch (e) {
      setFlash({ appearance: 'error', text: 'Could not switch. Try again in a moment.' });
    }
    setBusy(null);
  };

  if (res.status === 'loading') return <Spinner size="large" label="Loading learning status" />;
  if (res.status === 'error') {
    return (
      <SectionMessage appearance="warning" title="Learning status unavailable">
        <Text>{res.message || 'Try again in a moment.'}</Text>
      </SectionMessage>
    );
  }
  const l = res.l;
  const history = l.history || [];
  const last = history[history.length - 1];
  const curve = history.flatMap((h, i) => {
    const label = `#${i + 1} · ${h.reviews} reviews`;
    const out = [];
    if (typeof h.rules === 'number') out.push({ run: label, series: 'Rules alone', pct: Math.round(h.rules * 100) });
    if (typeof h.retrained === 'number') out.push({ run: label, series: 'Learned layer (held out)', pct: Math.round(h.retrained * 100) });
    return out;
  });
  const historyRows = history
    .slice()
    .reverse()
    .map((h, i) => ({
      key: `${h.at}-${i}`,
      cells: [
        { key: 'at', content: <Text>{fmtDate(h.at)}</Text> },
        { key: 'reviews', content: <Text>{String(h.reviews)}</Text> },
        { key: 'rules', content: <Text>{pctOrDash(h.rules)}</Text> },
        { key: 'learned', content: <Text weight="semibold">{pctOrDash(h.retrained)}</Text> },
        {
          key: 'switched',
          content: h.activated ? <Lozenge appearance="success">Switched on</Lozenge> : <Lozenge>Kept previous</Lozenge>,
        },
        { key: 'why', content: <Text size="small">{h.reason}</Text> },
      ],
    }));

  return (
    <Stack space="space.300">
      <Section
        title="How the agent learns from clinicians"
        description="Each draft keeps the engine's measurements for all 18 elements. After every clinician review, the agent retrains a small learned layer on top of its rules, checks it on reviews it was not trained on, and only switches to it when it agrees with clinicians more often. Synthetic data."
        after={
          <Inline space="space.100" alignBlock="center">
            <Button onClick={() => switchMode(l.mode === 'rules' ? 'learned' : 'rules')} isDisabled={!!busy}>
              {l.mode === 'rules' ? 'Use learned layer' : 'Use rules only'}
            </Button>
            <LoadingButton appearance="primary" isLoading={busy === 'retrain'} isDisabled={!!busy} onClick={retrainNow}>
              Retrain now
            </LoadingButton>
          </Inline>
        }
      >
        {flash ? (
          <SectionMessage appearance={flash.appearance}>
            <Text>{flash.text}</Text>
          </SectionMessage>
        ) : null}
        <Inline space="space.200" shouldWrap>
          <Kpi label="Agent is scoring with" value={l.active?.kind === 'rules' ? 'Rules' : l.active?.kind === 'clinic' ? 'Clinic model' : 'Pre-trained'} hint={l.active?.label} />
          <Kpi label="Reviews it can learn from" value={String(l.learnableReviews)} hint="Reviewed drafts that kept the engine's measurements" />
          <Kpi
            label="Held-out agreement (latest)"
            value={pctOrDash(last?.retrained)}
            hint={last ? `Rules alone: ${pctOrDash(last.rules)} on the same reviews` : 'Appears after the first retrain'}
          />
          <Kpi label="Last retrained" value={l.lastTrainedAt ? fmtDate(l.lastTrainedAt) : '—'} hint={`${l.lastTrainedReviews || 0} reviews at the time`} small />
        </Inline>
        {l.remote && l.remote.ok === false ? (
          <SectionMessage appearance="warning">
            <Text>{`The scoring service could not be reached to confirm which model it uses (${l.remote.error}).`}</Text>
          </SectionMessage>
        ) : null}
        {l.remote?.synced ? (
          <Text size="small" color="color.text.subtlest">The scoring service had restarted; it was re-synced with this site's model.</Text>
        ) : null}
      </Section>

      <Section
        title="Agreement with clinicians, retrain by retrain"
        description="Share of element scores that matched the clinician's final score, measured only on reviews each model was not trained on."
      >
        {curve.length ? (
          <LineChart data={curve} xAccessor="run" yAccessor="pct" colorAccessor="series" height={300} hideMenu showBorder={false} />
        ) : (
          <Text color="color.text.subtlest">No retraining yet. It runs automatically after each saved review, or press “Retrain now”.</Text>
        )}
      </Section>

      <Section title="Retraining history" description="Newest first. A new model is only switched on when it beats the current one on held-out reviews.">
        <DynamicTable
          head={{
            cells: [
              { key: 'at', content: 'When' },
              { key: 'reviews', content: 'Reviews' },
              { key: 'rules', content: 'Rules alone' },
              { key: 'learned', content: 'Learned (held out)' },
              { key: 'switched', content: 'Result' },
              { key: 'why', content: 'Why' },
            ],
          }}
          rows={historyRows}
          rowsPerPage={8}
          emptyView={<Text color="color.text.subtlest">No retraining yet.</Text>}
          label="Retraining history"
        />
      </Section>
    </Stack>
  );
};

const App = () => {
  const [includeSeed, setIncludeSeed] = useState(true);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (seed) => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke('getDashboard', { includeSeed: seed });
      if (!res?.ok) setError(res?.error?.message || 'Could not load review records.');
      else setData(res);
    } catch (e) {
      setError('Could not reach Constellate. Try again in a moment.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(includeSeed);
  }, [load, includeSeed]);

  const m = data?.metrics;
  const hiddenSeed = m && !includeSeed ? m.seedCount : 0;

  return (
    <Box xcss={pageStyle}>
      <Stack space="space.300">
        <Box xcss={heroStyle}>
        <Stack space="space.200">
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Lozenge appearance="discovery" isBold>Synthetic data</Lozenge>
            <Text size="small" weight="medium" color="color.text.subtle">Constellate · Agent vs clinician</Text>
          </Inline>
          <Heading size="xxlarge" as="h1">Scoring agreement</Heading>
          <Text color="color.text.subtle">
            How often clinicians accept the Constellate Scoring Agent's draft scores for the complex figure task, computed only
            from recorded clinician reviews. The clinician's decision is always final.
          </Text>

        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Inline space="space.100" alignBlock="center">
            <Toggle id="include-seed" isChecked={includeSeed} onChange={() => setIncludeSeed((v) => !v)} />
            <Label labelFor="include-seed">Include synthetic seed records</Label>
            {hiddenSeed ? <Text size="small" color="color.text.subtlest">{`${hiddenSeed} hidden`}</Text> : null}
          </Inline>
          <Inline space="space.100" alignBlock="center">
            {data?.generatedAt ? <Text size="small" color="color.text.subtlest">{`Updated ${fmtDate(data.generatedAt)}`}</Text> : null}
            <Button iconBefore="refresh" onClick={() => load(includeSeed)} isDisabled={loading}>
              Refresh
            </Button>
          </Inline>
        </Inline>
        </Stack>
        </Box>

        {error ? (
          <SectionMessage appearance="error" title="Dashboard unavailable">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}

        {!m && loading ? (
          <Inline alignInline="center">
            <Spinner size="large" label="Loading review records" />
          </Inline>
        ) : null}

        {m && m.itemsScored === 0 ? (
          <EmptyState
            header="No clinician reviews yet"
            description={
              hiddenSeed
                ? 'Only synthetic seed records exist. Turn on “Include synthetic seed records”, or review a draft score on a “Score: Complex Figure” work item.'
                : 'Agreement appears here once a clinician saves a review in the Constellate Review panel of a “Score: Complex Figure” work item.'
            }
          />
        ) : null}

        {m && m.itemsScored > 0 ? <Dashboard m={m} /> : null}
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
