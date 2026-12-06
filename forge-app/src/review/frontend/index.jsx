// Constellate Review — jira:issuePanel (UI Kit, render: native).
// The clinician accepts, adjusts or rejects each element of the agent's draft score.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  Image,
  Inline,
  Link,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
  User,
  xcss,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { MAX_TOTAL, SCORE_VALUES } from '../../shared/constants.js';
import { LOW_CONFIDENCE, formatScore } from '../logic.js';
import { CHECK_FIRST, selectCheckFirst } from '../metrics.js';

// ---------- styles (design tokens only; see docs/review-ui.md "Visual design") ----------
const cardStyle = xcss({
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  boxShadow: 'elevation.shadow.raised',
  padding: 'space.300',
});
const tileStyle = xcss({
  backgroundColor: 'elevation.surface.sunken',
  borderRadius: 'radius.medium',
  padding: 'space.200',
  minWidth: '150px',
  flexGrow: '1',
});
const checkFirstStyle = xcss({
  backgroundColor: 'color.background.accent.yellow.subtlest',
  borderColor: 'color.border.accent.yellow',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.250',
});
const checkFirstRowStyle = xcss({
  backgroundColor: 'elevation.surface',
  borderRadius: 'radius.medium',
  paddingBlock: 'space.100',
  paddingInline: 'space.150',
});
const imageFrameStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.100',
  backgroundColor: 'elevation.surface',
});

const SCORE_OPTIONS = SCORE_VALUES.slice()
  .reverse()
  .map((v) => ({
    value: String(v),
    label: { 2: '2 — accurate, placed', 1: '1 — distorted or misplaced', 0.5: '0.5 — distorted and misplaced', 0: '0 — absent' }[v] || String(v),
  }));
const optionFor = (score) => SCORE_OPTIONS.find((o) => Number(o.value) === score) || null;

const STATUS_APPEARANCE = { new: 'default', indeterminate: 'inprogress', done: 'success' };
const DECISION_LABEL = {
  accepted_unchanged: { text: 'Accepted unchanged', appearance: 'success' },
  accepted_with_adjustments: { text: 'Accepted with adjustments', appearance: 'inprogress' },
  rejected: { text: 'Draft rejected', appearance: 'removed' },
};
const ACTION_LABEL = { accept: 'Accepted', adjust: 'Adjusted', reject: 'Rejected' };

const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
};
const pct = (x) => `${Math.round(x * 100)}%`;

// ---------- small pieces ----------
const SyntheticLozenge = () => <Lozenge appearance="discovery" isBold>Synthetic</Lozenge>;

const StatusLozenge = ({ status }) =>
  status ? <Lozenge appearance={STATUS_APPEARANCE[status.category] || 'default'}>{status.name}</Lozenge> : null;

const ScoreTile = ({ label, value, hint }) => (
  <Box xcss={tileStyle}>
    <Stack space="space.050">
      <Text size="small" weight="medium" color="color.text.subtlest">{label}</Text>
      <Heading size="large" as="span">{value}</Heading>
      {hint ? <Text size="small" color="color.text.subtle">{hint}</Text> : null}
    </Stack>
  </Box>
);

const ConfidenceLozenge = ({ value }) => {
  if (typeof value !== 'number') return <Text color="color.text.subtlest">—</Text>;
  if (value < LOW_CONFIDENCE) return <Lozenge appearance="moved">{`${pct(value)} · low`}</Lozenge>;
  return <Lozenge appearance={value >= 0.8 ? 'success' : 'default'}>{pct(value)}</Lozenge>;
};

const Card = ({ children }) => <Box xcss={cardStyle}>{children}</Box>;

const CardTitle = ({ title, description, after }) => (
  <Inline spread="space-between" alignBlock="center" shouldWrap>
    <Stack space="space.050">
      <Heading size="small" as="h3">{title}</Heading>
      {description ? <Text size="small" color="color.text.subtle">{description}</Text> : null}
    </Stack>
    {after || null}
  </Inline>
);

/** Overall agent confidence as a labelled bar. */
const ConfidenceMeter = ({ value }) => {
  if (typeof value !== 'number') return null;
  return (
    <Box xcss={tileStyle}>
      <Stack space="space.100">
        <Text size="small" weight="medium" color="color.text.subtlest">Overall agent confidence</Text>
        <Inline space="space.100" alignBlock="center">
          <Heading size="large" as="span">{pct(value)}</Heading>
          {value < CHECK_FIRST.lowConfidence ? <Lozenge appearance="moved">low</Lozenge> : null}
        </Inline>
        <ProgressBar
          value={Math.max(0, Math.min(1, value))}
          appearance={value >= 0.8 ? 'success' : 'default'}
          ariaLabel={`Overall agent confidence ${pct(value)}`}
        />
      </Stack>
    </Box>
  );
};

/** "Check these first": where clinicians usually adjust the agent, plus low-confidence elements. Guidance only. */
const CheckFirst = ({ items, history }) => {
  const historyNote =
    history?.status === 'ok'
      ? `Based on ${history.data.reviews} past clinician review${history.data.reviews === 1 ? '' : 's'} of other work items (synthetic data); an element's history counts once it has ${CHECK_FIRST.minReviews} or more reviews.`
      : history?.status === 'loading'
        ? 'Loading review history…'
        : 'Review history is unavailable right now, so only low agent confidence is shown.';
  return (
    <Box xcss={checkFirstStyle}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Heading size="small" as="h3">Check these first</Heading>
          <Badge appearance={items.length ? 'warning' : 'neutral'} max={false}>{items.length}</Badge>
          <Text size="small" color="color.text.subtle">Where your clinicians usually adjust the agent</Text>
        </Inline>
        {items.length ? (
          <Stack space="space.075">
            {items.map((it) => (
              <Box key={it.element_id} xcss={checkFirstRowStyle}>
                <Inline space="space.150" alignBlock="center" shouldWrap>
                  <Lozenge appearance="moved">{it.element_id}</Lozenge>
                  <Text weight="medium">{it.name}</Text>
                  <Text size="small" color="color.text.subtle">{it.reasons.map((r) => r.text).join(' · ')}</Text>
                </Inline>
              </Box>
            ))}
          </Stack>
        ) : (
          <Text size="small">
            Nothing stands out: past reviews rarely changed these elements and the agent is confident on all of them.
          </Text>
        )}
        <Text size="small" color="color.text.subtlest">{`Guidance only; it does not change any score or what is saved. ${historyNote}`}</Text>
      </Stack>
    </Box>
  );
};

const DraftBanner = () => (
  <SectionMessage appearance="information" title="Draft score for clinician review — you make the final decision">
    <Text>
      Synthetic data. The Constellate Scoring Agent proposed a score for each of the 18 rubric elements. Accept, adjust or
      reject each one; nothing is recorded until you save.
    </Text>
  </SectionMessage>
);

const AnnotatedImage = ({ image }) => {
  if (!image) return null;
  if (image.status === 'ok' && image.dataUri) {
    return (
      <Stack space="space.100">
        <Heading size="xsmall" as="h3">Annotated drawing</Heading>
        <Box xcss={imageFrameStyle}>
          <Image src={image.dataUri} alt="Synthetic drawing annotated with the agent's per-element boxes" width="100%" />
        </Box>
        <Text size="small" color="color.text.subtlest">
          Boxes mark where the agent located each element. Compare with the original drawing in Attachments.
        </Text>
      </Stack>
    );
  }
  const reason =
    image.status === 'too_large'
      ? 'The annotated image is too large to preview here.'
      : image.status === 'missing'
        ? 'The annotated image attachment was not found on this work item.'
        : 'The annotated image could not be loaded.';
  return (
    <SectionMessage appearance="warning" title="Annotated drawing unavailable">
      <Text>
        {reason}{' '}
        {image.href ? <Link href={image.href} openNewTab>Open the attachment</Link> : 'Check the Attachments section.'}
      </Text>
    </SectionMessage>
  );
};

const FlagList = ({ flags }) => {
  if (!flags?.length) return null;
  return (
    <Stack space="space.100">
      <Heading size="xsmall" as="h3">Flags from the agent</Heading>
      {flags.map((f, i) => (
        <Inline key={`${f.code}-${i}`} space="space.100" alignBlock="center">
          <Lozenge appearance={f.severity === 'warning' ? 'moved' : 'default'}>{f.code.replace(/_/g, ' ').toLowerCase()}</Lozenge>
          <Text>{f.message}</Text>
        </Inline>
      ))}
    </Stack>
  );
};

/**
 * "Show on drawing": a close-up of one element and where it sits in the whole drawing, shown inside
 * the element's own row so it is visible next to the decision buttons (the full drawing is far above).
 */
const ElementFocus = ({ view }) => {
  if (!view) return null;
  if (view.status === 'loading') {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label="Loading close-up" />
        <Text size="small" color="color.text.subtle">Finding it on the drawing…</Text>
      </Inline>
    );
  }
  if (view.status === 'error') {
    return <Text size="small" color="color.text.danger">{view.message || 'Could not show this element.'}</Text>;
  }
  return (
    <Stack space="space.075">
      <Box xcss={imageFrameStyle}>
        <Image src={view.closeUp} alt={`Close-up of ${view.name}`} width="100%" />
      </Box>
      <Text size="small" color="color.text.subtlest">Close-up</Text>
      <Box xcss={imageFrameStyle}>
        <Image src={view.locator} alt={`Where ${view.name} is in the drawing`} width="100%" />
      </Box>
      <Text size="small" color="color.text.subtlest">Where it is in the drawing</Text>
    </Stack>
  );
};

/** Element cell: name, id, guidance lozenge and the "Show on drawing" toggle with its images. */
const ElementCell = ({ element, checkFirst, focus, onToggle }) => (
  <Stack space="space.075">
    <Text weight="medium">{element.name}</Text>
    <Inline space="space.075" alignBlock="center" shouldWrap>
      <Text size="small" color="color.text.subtlest">{element.element_id}</Text>
      {checkFirst ? <Lozenge appearance="moved">Check first</Lozenge> : null}
    </Inline>
    <Button appearance="subtle" spacing="compact" isSelected={!!focus} onClick={onToggle}>
      {focus ? 'Hide' : 'Show on drawing'}
    </Button>
    <ElementFocus view={focus ? { ...focus, name: element.name } : null} />
  </Stack>
);

/** Per-element close-ups, fetched on demand and cached for the panel's lifetime (keyed by run + element). */
function useElementViews(issueKey, runId) {
  const [views, setViews] = useState({});
  const [open, setOpen] = useState(() => new Set());
  const toggle = useCallback(
    async (elementId) => {
      const key = `${runId}:${elementId}`;
      setOpen((prev) => {
        const next = new Set(prev);
        if (next.has(elementId)) next.delete(elementId);
        else next.add(elementId);
        return next;
      });
      if (views[key] && views[key].status !== 'error') return;
      setViews((prev) => ({ ...prev, [key]: { status: 'loading' } }));
      try {
        const res = await invoke('getElementView', { issueKey, elementId, runId });
        setViews((prev) => ({
          ...prev,
          [key]: res?.ok
            ? { status: 'ok', closeUp: res.closeUp, locator: res.locator }
            : { status: 'error', message: res?.error?.message },
        }));
      } catch (e) {
        setViews((prev) => ({ ...prev, [key]: { status: 'error', message: 'Could not load the close-up. Try again.' } }));
      }
    },
    [issueKey, runId, views],
  );
  const viewFor = (elementId) => (open.has(elementId) ? views[`${runId}:${elementId}`] || { status: 'loading' } : null);
  return { viewFor, toggle };
}

/** Copy vs immediate vs delayed recall for this case: totals and how much was retained. */
const RecallProfile = ({ profile, currentKey }) => {
  if (!profile || (!profile.hasRecallItems && profile.scored < 2)) return null;
  return (
    <Card>
      <Stack space="space.150">
        <CardTitle
          title="Recall profile"
          description="The same figure drawn three times: copied, then from memory right away and after a delay. Clinician-reviewed totals are used where available, otherwise the agent's draft. Synthetic data."
        />
        <Inline space="space.150" shouldWrap>
          {profile.trials.map((t) => (
            <ScoreTile
              key={t.trial}
              label={`${t.name}${t.key === currentKey ? ' (this item)' : ''}`}
              value={typeof t.total === 'number' ? `${formatScore(t.total)} / ${MAX_TOTAL}` : '—'}
              hint={[
                typeof t.retention === 'number' ? `${pct(t.retention)} of the copy` : null,
                t.source === 'final' ? 'clinician reviewed' : t.source === 'draft' ? 'agent draft' : t.key ? 'not scored yet' : 'no work item',
              ]
                .filter(Boolean)
                .join(' · ')}
            />
          ))}
        </Inline>
      </Stack>
    </Card>
  );
};

// ---------- review form ----------
function initialDecisions(existing) {
  const out = {};
  for (const e of existing?.elements || []) {
    if (existing.decision === 'rejected') continue;
    out[e.element_id] = { action: e.action, final: e.action === 'accept' ? null : e.final_score, comment: e.comment || '' };
  }
  return out;
}

function liveTotals(elements, decisions) {
  let total = 0;
  let decided = 0;
  for (const e of elements) {
    const d = decisions[e.element_id];
    if (!d) continue;
    if (d.action === 'accept') {
      total += e.score;
      decided += 1;
    } else if (typeof d.final === 'number') {
      total += d.final;
      decided += 1;
    }
  }
  return { total, decided };
}

const ReviewForm = ({ state, onSaved, prefill, onCancelRevise, history }) => {
  const { draft, issue } = state;
  const elements = draft.score.per_element;
  // Guidance only: never feeds into decisions, defaults or the save payload.
  const checkFirst = useMemo(
    () => selectCheckFirst(elements, history?.status === 'ok' ? history.data : null),
    [elements, history],
  );
  const checkFirstIds = useMemo(() => new Set(checkFirst.map((c) => c.element_id)), [checkFirst]);
  const [decisions, setDecisions] = useState(() => initialDecisions(prefill));
  const [saving, setSaving] = useState(null); // 'save' | 'reject'
  const [error, setError] = useState(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const { viewFor, toggle: toggleView } = useElementViews(issue.key, draft.runId);

  const setDecision = (id, patch) =>
    setDecisions((prev) => ({ ...prev, [id]: { action: null, final: null, comment: '', ...prev[id], ...patch } }));

  const { total: clinicianTotal, decided } = useMemo(() => liveTotals(elements, decisions), [elements, decisions]);
  const allDecided = decided === elements.length;
  const missingScores = elements.filter((e) => {
    const d = decisions[e.element_id];
    return d && d.action !== 'accept' && typeof d.final !== 'number';
  }).length;

  const acceptRemaining = () =>
    setDecisions((prev) => {
      const next = { ...prev };
      for (const e of elements) if (!next[e.element_id]?.action) next[e.element_id] = { action: 'accept', final: null, comment: '' };
      return next;
    });

  const submit = async (decision) => {
    setSaving(decision === 'rejected' ? 'reject' : 'save');
    setError(null);
    const payload = {
      issueKey: issue.key,
      runId: draft.runId,
      decision: decision === 'rejected' ? 'rejected' : 'reviewed',
      comment: decision === 'rejected' ? rejectReason : undefined,
      elements:
        decision === 'rejected'
          ? []
          : elements.map((e) => {
              const d = decisions[e.element_id];
              return {
                element_id: e.element_id,
                action: d.action,
                final_score: d.action === 'accept' ? e.score : d.final,
                comment: d.comment || undefined,
              };
            }),
    };
    try {
      const res = await invoke('saveReview', payload);
      if (!res?.ok) {
        setError(res?.error || { message: 'The review could not be saved.' });
        setSaving(null);
        return;
      }
      setRejectOpen(false);
      onSaved(res);
    } catch (e) {
      setError({ message: 'The review could not be saved. Check your connection and try again.' });
      setSaving(null);
    }
  };

  const head = {
    cells: [
      { key: 'element', content: 'Element', width: 26 },
      { key: 'agent', content: 'Agent', width: 7 },
      { key: 'confidence', content: 'Confidence', width: 11 },
      { key: 'note', content: 'Agent note', width: 20 },
      { key: 'decision', content: 'Your decision', width: 18 },
      { key: 'final', content: 'Final score', width: 18 },
    ],
  };

  const rows = elements.map((e) => {
    const d = decisions[e.element_id] || {};
    const needsScore = d.action === 'adjust' || d.action === 'reject';
    return {
      key: e.element_id,
      isHighlighted: typeof e.confidence === 'number' && e.confidence < LOW_CONFIDENCE && !d.action,
      cells: [
        {
          key: 'element',
          content: (
            <ElementCell
              element={e}
              checkFirst={checkFirstIds.has(e.element_id)}
              focus={viewFor(e.element_id)}
              onToggle={() => toggleView(e.element_id)}
            />
          ),
        },
        { key: 'agent', content: <Text weight="semibold">{`${formatScore(e.score)} / ${e.max ?? 2}`}</Text> },
        { key: 'confidence', content: <ConfidenceLozenge value={e.confidence} /> },
        { key: 'note', content: <Text size="small">{e.note || '—'}</Text> },
        {
          key: 'decision',
          content: (
            <ButtonGroup label={`Decision for ${e.name}`}>
              <Button spacing="compact" isSelected={d.action === 'accept'} onClick={() => setDecision(e.element_id, { action: 'accept', final: null })}>
                Accept
              </Button>
              <Button
                spacing="compact"
                isSelected={d.action === 'adjust'}
                onClick={() => setDecision(e.element_id, { action: 'adjust', final: d.action === 'reject' ? d.final : null })}
              >
                Adjust
              </Button>
              <Button
                spacing="compact"
                isSelected={d.action === 'reject'}
                onClick={() => setDecision(e.element_id, { action: 'reject', final: d.action === 'adjust' ? d.final : null })}
              >
                Reject
              </Button>
            </ButtonGroup>
          ),
        },
        {
          key: 'final',
          content: !d.action ? (
            <Text color="color.text.subtlest">Not decided</Text>
          ) : !needsScore ? (
            <Text weight="semibold">{formatScore(e.score)}</Text>
          ) : (
            <Stack space="space.050">
              <Select
                spacing="compact"
                placeholder={d.action === 'reject' ? 'Your score (required)' : 'Your score'}
                options={SCORE_OPTIONS}
                value={optionFor(d.final)}
                isInvalid={typeof d.final !== 'number'}
                onChange={(opt) => setDecision(e.element_id, { final: opt ? Number(opt.value) : null })}
              />
              <Textfield
                isCompact
                placeholder="Reason (optional)"
                value={d.comment || ''}
                maxLength={500}
                onChange={(ev) => setDecision(e.element_id, { comment: ev.target.value })}
              />
            </Stack>
          ),
        },
      ],
    };
  });

  const lowCount = elements.filter((e) => typeof e.confidence === 'number' && e.confidence < LOW_CONFIDENCE).length;

  return (
    <Stack space="space.300">
      <Card>
        <Stack space="space.200">
          <CardTitle
            title="Draft summary"
            description="The agent's proposal next to your running total. Nothing is recorded until you save."
          />
          <Inline space="space.150" shouldWrap>
            <ScoreTile label="Agent draft total" value={`${formatScore(draft.score.total_score)} / ${MAX_TOTAL}`} hint={typeof draft.score.overall_confidence === 'number' ? `Overall confidence ${pct(draft.score.overall_confidence)}` : null} />
            <ScoreTile
              label="Your total (live)"
              value={decided ? `${formatScore(clinicianTotal)} / ${MAX_TOTAL}` : '—'}
              hint={`${decided} of ${elements.length} elements decided`}
            />
            <ConfidenceMeter value={draft.score.overall_confidence} />
          </Inline>
          <ProgressBar
            value={elements.length ? decided / elements.length : 0}
            appearance={allDecided ? 'success' : 'default'}
            ariaLabel={`${decided} of ${elements.length} elements decided`}
          />
        </Stack>
      </Card>

      <CheckFirst items={checkFirst} history={history} />

      <AnnotatedImage image={state.annotatedImage} />
      <FlagList flags={draft.score.flags} />

      <Card>
        <Stack space="space.150">
          <CardTitle
            title="Per-element review"
            description={`Accept, adjust or reject each of the ${elements.length} rubric elements.`}
            after={
              <Button appearance="subtle" iconBefore="check" isDisabled={allDecided} onClick={acceptRemaining}>
                Accept all remaining
              </Button>
            }
          />
          {lowCount ? (
            <SectionMessage appearance="warning">
              <Text>
                {`${lowCount} element${lowCount === 1 ? '' : 's'} scored with low confidence (below ${pct(LOW_CONFIDENCE)}). Highlighted rows deserve a closer look.`}
              </Text>
            </SectionMessage>
          ) : null}
          <DynamicTable head={head} rows={rows} rowsPerPage={elements.length} label="Per-element draft scores" />
        </Stack>
      </Card>

      {error ? (
        <SectionMessage appearance="error" title="Review not saved">
          <Stack space="space.050">
            <Text>{error.message}</Text>
            {(error.details || []).slice(1).map((m) => (
              <Text key={m} size="small">{m}</Text>
            ))}
          </Stack>
        </SectionMessage>
      ) : null}

      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Text size="small" color="color.text.subtle">
          {allDecided
            ? missingScores
              ? `Choose a final score for ${missingScores} adjusted or rejected element${missingScores === 1 ? '' : 's'}.`
              : 'Saving records your review and moves this item to Scored.'
            : `${elements.length - decided} element${elements.length - decided === 1 ? '' : 's'} left to decide.`}
        </Text>
        <ButtonGroup label="Review actions">
          {onCancelRevise ? (
            <Button appearance="subtle" onClick={onCancelRevise} isDisabled={!!saving}>
              Cancel
            </Button>
          ) : null}
          <Button onClick={() => setRejectOpen(true)} isDisabled={!!saving}>
            Reject draft
          </Button>
          <LoadingButton appearance="primary" isLoading={saving === 'save'} isDisabled={!allDecided || !!saving} onClick={() => submit('reviewed')}>
            Save review
          </LoadingButton>
        </ButtonGroup>
      </Inline>

      <ModalTransition>
        {rejectOpen ? (
          <Modal onClose={() => !saving && setRejectOpen(false)}>
            <ModalHeader>
              <ModalTitle appearance="warning">Reject this draft score?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>
                  The whole draft is discarded and recorded as rejected. No final scores are saved; score the drawing manually or
                  re-run the agent after fixing the cause. The status is not changed.
                </Text>
                <TextArea
                  placeholder="Why is the draft unusable? (optional, e.g. wrong page attached)"
                  value={rejectReason}
                  maxLength={500}
                  onChange={(ev) => setRejectReason(ev.target.value)}
                />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setRejectOpen(false)} isDisabled={!!saving}>
                Keep reviewing
              </Button>
              <LoadingButton appearance="danger" isLoading={saving === 'reject'} onClick={() => submit('rejected')}>
                Reject draft
              </LoadingButton>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
};

// ---------- read-only summary ----------
const ReviewSummary = ({ state, onRevise }) => {
  const r = state.existingReview;
  const d = DECISION_LABEL[r.decision] || { text: r.decision, appearance: 'default' };
  const unchanged = r.elements.filter((e) => e.action === 'accept').length;
  const changed = r.elements.filter((e) => e.action !== 'accept');
  const rejected = r.decision === 'rejected';

  return (
    <Stack space="space.300">
      <SectionMessage appearance={rejected ? 'warning' : 'success'} title={rejected ? 'Draft score rejected by clinician' : 'Clinician review recorded'}>
        <Stack space="space.050">
          <Text>
            Reviewed by <User accountId={r.reviewerAccountId} /> on {fmtDate(r.reviewedAt)}
            {r.revision > 1 ? ` · revision ${r.revision}` : ''}
          </Text>
          {r.comment ? <Text color="color.text.subtle">{`Note: ${r.comment}`}</Text> : null}
        </Stack>
      </SectionMessage>

      <Card>
        <Stack space="space.200">
          <CardTitle title="Review summary" description="What the clinician recorded against the agent draft." />
          <Inline space="space.150" shouldWrap>
            <ScoreTile label="Agent draft total" value={`${formatScore(r.agentTotal)} / ${MAX_TOTAL}`} />
            <ScoreTile label="Final total" value={rejected ? '—' : `${formatScore(r.finalTotal)} / ${MAX_TOTAL}`} hint={rejected ? 'Scored manually' : null} />
            <ScoreTile label="Agreement" value={rejected ? '—' : `${unchanged} / ${r.elements.length}`} hint={rejected ? null : 'elements accepted unchanged'} />
            <Box xcss={tileStyle}>
              <Stack space="space.050">
                <Text size="small" weight="medium" color="color.text.subtlest">Decision</Text>
                <Lozenge appearance={d.appearance} isBold>{d.text}</Lozenge>
              </Stack>
            </Box>
          </Inline>
          {!rejected && r.elements.length ? (
            <ProgressBar
              value={unchanged / r.elements.length}
              appearance="success"
              ariaLabel={`${unchanged} of ${r.elements.length} elements accepted unchanged`}
            />
          ) : null}
        </Stack>
      </Card>

      {!rejected && changed.length ? (
        <Card>
          <Stack space="space.150">
            <CardTitle title="Changes from the agent draft" description="Elements where the clinician's final score differs from the agent's." />
            <DynamicTable
              head={{
                cells: [
                  { key: 'element', content: 'Element' },
                  { key: 'action', content: 'Action' },
                  { key: 'agent', content: 'Agent' },
                  { key: 'final', content: 'Final' },
                  { key: 'comment', content: 'Reason' },
                ],
              }}
              rows={changed.map((e) => ({
                key: e.element_id,
                cells: [
                  { key: 'element', content: `${e.element_id} ${e.name}` },
                  { key: 'action', content: <Lozenge appearance={e.action === 'reject' ? 'removed' : 'inprogress'}>{ACTION_LABEL[e.action]}</Lozenge> },
                  { key: 'agent', content: formatScore(e.agent_score) },
                  { key: 'final', content: <Text weight="semibold">{formatScore(e.final_score)}</Text> },
                  { key: 'comment', content: e.comment || '—' },
                ],
              }))}
              label="Elements changed by the clinician"
            />
          </Stack>
        </Card>
      ) : null}

      <AnnotatedImage image={state.annotatedImage} />

      <Inline>
        <Button iconBefore="edit" onClick={onRevise}>
          Revise review
        </Button>
      </Inline>
    </Stack>
  );
};

// ---------- app shell ----------
const Header = ({ state }) => (
  <Inline space="space.100" alignBlock="center" shouldWrap>
    <SyntheticLozenge />
    <StatusLozenge status={state.issue?.status} />
    {state.draft?.source === 'seed' ? <Lozenge appearance="discovery">Synthetic seed</Lozenge> : null}
    {state.draft?.draftedAt ? (
      <Text size="small" color="color.text.subtlest">{`Drafted ${fmtDate(state.draft.draftedAt)} · rubric ${state.draft.score?.rubric_version || 'ccf-1.0'}`}</Text>
    ) : null}
  </Inline>
);

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [state, setState] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [revising, setRevising] = useState(false);
  const [flash, setFlash] = useState(null);
  const [history, setHistory] = useState({ status: 'idle' });

  const load = useCallback(async () => {
    if (!issueKey) return;
    setLoadError(null);
    try {
      const res = await invoke('getReviewState', { issueKey });
      if (!res?.ok) setLoadError(res?.error?.message || 'Could not load the review.');
      else setState(res);
    } catch (e) {
      setLoadError('Could not reach Constellate. Try again in a moment.');
    }
  }, [issueKey]);

  useEffect(() => {
    load();
  }, [load]);

  // "Check these first" history is loaded separately so the panel never waits on it; any failure
  // degrades to low-confidence guidance only.
  const wantsHistory = !!(state?.isScoreItem && state?.draft);
  useEffect(() => {
    if (!issueKey || !wantsHistory) return undefined;
    let cancelled = false;
    setHistory({ status: 'loading' });
    invoke('getElementHistory', { issueKey })
      .then((res) => {
        if (!cancelled) setHistory(res?.ok && res.history ? { status: 'ok', data: res.history } : { status: 'unavailable' });
      })
      .catch(() => {
        if (!cancelled) setHistory({ status: 'unavailable' });
      });
    return () => {
      cancelled = true;
    };
  }, [issueKey, wantsHistory]);

  // Recall profile (copy / immediate / delayed) for the case; optional, never blocks the panel.
  const [trialProfile, setTrialProfile] = useState(null);
  const isScore = !!state?.isScoreItem;
  const reviewRev = state?.existingReview?.revision || 0;
  useEffect(() => {
    if (!issueKey || !isScore) return undefined;
    let cancelled = false;
    invoke('getTrialProfile', { issueKey })
      .then((res) => {
        if (!cancelled && res?.ok) setTrialProfile(res.profile);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [issueKey, isScore, reviewRev]);

  const onSaved = (res) => {
    const t = res.transition;
    let message;
    let appearance = 'success';
    if (!t.attempted) message = `${res.summary} The status was not changed.`;
    else if (t.ok) message = `${res.summary} Moved to ${t.status}.`;
    else if (t.error) {
      appearance = 'warning';
      message = `${res.summary} The status could not be changed with your Jira permissions (${t.error}); ask a project admin or move the work item manually.`;
    } else {
      appearance = 'warning';
      message = `${res.summary} No transition to Scored was available${t.available?.length ? ` (available: ${t.available.join(', ')})` : ''}; move the work item manually.`;
    }
    if (!res.commentPosted) message += ' The summary comment could not be posted.';
    const lrn = res.learning;
    let learned = null;
    if (lrn?.ok && !lrn.skipped) {
      const pctTxt = (x) => (typeof x === 'number' ? `${Math.round(x * 100)}%` : '—');
      learned = lrn.activated
        ? `The agent learned from this review: it retrained on ${lrn.reviews} reviewed drawings and now agrees with clinicians ${pctTxt(lrn.retrained)} of the time on held-out reviews (rules alone: ${pctTxt(lrn.rules)}).`
        : `The agent retrained on ${lrn.reviews} reviewed drawings. ${lrn.reason}`;
    } else if (lrn && !lrn.ok) learned = lrn.reason;
    setFlash({ appearance, message, learned });
    setRevising(false);
    setState((s) => ({ ...s, existingReview: res.record, issue: t.ok ? { ...s.issue, status: { name: t.status, category: 'done' } } : s.issue }));
    load();
  };

  if (loadError) {
    return (
      <SectionMessage appearance="error" title="Constellate Review is unavailable">
        <Stack space="space.100">
          <Text>{loadError}</Text>
          <Inline>
            <Button onClick={load}>Try again</Button>
          </Inline>
        </Stack>
      </SectionMessage>
    );
  }
  if (!state) {
    return (
      <Inline alignInline="center">
        <Spinner size="large" label="Loading draft score" />
      </Inline>
    );
  }

  if (!state.isScoreItem) {
    return (
      <SectionMessage appearance="information" title="Nothing to review here">
        <Text>
          Constellate Review applies to “Score: Complex Figure” work items (label constellate-score-cfig). Open the scoring item
          under this case to review the agent’s draft score.
        </Text>
      </SectionMessage>
    );
  }

  if (!state.draft) {
    return (
      <Stack space="space.200">
        <Header state={state} />
        <EmptyState
          header="No draft score yet"
          description="Attach the scanned drawing (PNG or JPEG) to this work item, then assign it to “Constellate Scoring Agent”. The agent posts a draft score for clinician review here within a minute."
          primaryAction={<Button onClick={load}>Refresh</Button>}
        />
        {state.existingReview ? (
          <Text size="small" color="color.text.subtlest">A previous review is stored for this item, but its draft is no longer available.</Text>
        ) : null}
      </Stack>
    );
  }

  const review = state.existingReview;
  const reviewMatchesDraft = review && (!review.runId || !state.draft.runId || review.runId === state.draft.runId);
  const showSummary = review && reviewMatchesDraft && !revising;

  return (
    <Stack space="space.300">
      <Header state={state} />
      <RecallProfile profile={trialProfile} currentKey={state.issue?.key} />
      {flash ? (
        <SectionMessage appearance={flash.appearance} title="Review saved">
          <Stack space="space.075">
            <Text>{flash.message}</Text>
            {flash.learned ? <Text size="small" color="color.text.subtle">{flash.learned}</Text> : null}
          </Stack>
        </SectionMessage>
      ) : null}
      {showSummary ? (
        <ReviewSummary
          state={state}
          onRevise={() => {
            setFlash(null);
            setRevising(true);
          }}
        />
      ) : (
        <Stack space="space.300">
          <DraftBanner />
          {review && !reviewMatchesDraft ? (
            <SectionMessage appearance="information">
              <Text>The agent posted a new draft after the last review. Review the new draft below.</Text>
            </SectionMessage>
          ) : null}
          <ReviewForm
            key={`${state.draft.runId}-${revising ? 'revise' : 'new'}`}
            state={state}
            prefill={revising && reviewMatchesDraft ? review : null}
            onSaved={onSaved}
            onCancelRevise={revising ? () => setRevising(false) : null}
            history={history}
          />
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
