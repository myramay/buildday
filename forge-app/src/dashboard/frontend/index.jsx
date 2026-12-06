// Constellate — Scoring Agreement (jira:globalPage, UI Kit, render: native).
// Agent-vs-clinician agreement computed only from stored review records (contracts §5).
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Toggle,
  Label,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { MAX_TOTAL } from '../../shared/constants.js';
import { formatDuration, formatNumber, formatPct, formatSigned } from '../../review/metrics.js';
import { formatScore } from '../../review/logic.js';

const pageStyle = xcss({ padding: 'space.300', maxWidth: '1200px' });
const tileStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'border.radius',
  padding: 'space.200',
  minWidth: '170px',
});
const panelStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.200',
});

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

const Kpi = ({ label, value, hint }) => (
  <Box xcss={tileStyle}>
    <Stack space="space.050">
      <Text size="small" color="color.text.subtlest">{label}</Text>
      <Heading size="large" as="span">{value}</Heading>
      {hint ? <Text size="small" color="color.text.subtle">{hint}</Text> : null}
    </Stack>
  </Box>
);

const SourceLozenge = ({ source }) =>
  source === 'seed' ? <Lozenge appearance="discovery">Synthetic seed</Lozenge> : <Lozenge appearance="default">Agent run</Lozenge>;

const Section = ({ title, description, children }) => (
  <Box xcss={panelStyle}>
    <Stack space="space.150">
      <Stack space="space.050">
        <Heading size="small" as="h2">{title}</Heading>
        {description ? <Text size="small" color="color.text.subtle">{description}</Text> : null}
      </Stack>
      {children}
    </Stack>
  </Box>
);

const Dashboard = ({ m }) => {
  const chartData = m.elements.map((e) => ({ element: e.element_id, pct: Math.round((e.pctAcceptedUnchanged ?? 0) * 100) }));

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
        <Kpi label="Items scored" value={String(m.itemsScored)} hint={`${m.agentCount} agent runs · ${m.seedCount} synthetic seed`} />
        <Kpi label="Elements accepted unchanged" value={formatPct(m.pctAcceptedUnchanged)} hint={`${m.elementsReviewed} element decisions`} />
        <Kpi label="Mean |adjustment|" value={formatNumber(m.meanAbsAdjustment)} hint="points per element (0–2 scale)" />
        <Kpi label="Final − agent total" value={formatSigned(m.meanTotalDelta)} hint={`mean, out of ${MAX_TOTAL}`} />
        <Kpi label="Assignment → approval" value={formatDuration(m.avgAssignmentToApprovalMs)} hint="average turnaround" />
        <Kpi label="Draft rejection rate" value={formatPct(m.draftRejectionRate)} hint={`${m.rejectedCount} of ${m.itemsScored} drafts`} />
      </Inline>

      <Section
        title="Agreement by rubric element"
        description="Share of clinician decisions that accepted the agent's element score unchanged. Rejected drafts are excluded and counted in the rejection rate."
      >
        {chartData.length ? (
          <BarChart data={chartData} xAccessor="element" yAccessor="pct" height={320} title="Accepted unchanged (%)" hideMenu />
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
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading size="xlarge" as="h1">Scoring agreement</Heading>
            <Lozenge appearance="discovery" isBold>Synthetic data</Lozenge>
          </Inline>
          <Text color="color.text.subtle">
            How often clinicians accept the Constellate Scoring Agent's draft scores for the complex figure task, computed only
            from recorded clinician reviews. The clinician's decision is always final.
          </Text>
        </Stack>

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
