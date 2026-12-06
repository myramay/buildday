// Step 3 — "Create referral intake (JSM)" — best effort.
//
// Creates a Jira Service Management service project "Constellate Referrals" (key CREF) and a
// request type "Evaluation referral". Anything we cannot automate becomes a checklist item.
//
// REST (verified against the Jira v3 and JSM OpenAPI specs):
//   GET  /rest/servicedeskapi/servicedesk                               read:servicedesk-request
//   POST /rest/api/3/project (projectTypeKey service_desk)              manage:jira-configuration
//   GET  /rest/servicedeskapi/servicedesk/{id}/requesttype              read:servicedesk-request
//   POST /rest/servicedeskapi/servicedesk/{id}/requesttype              read:/write:requesttype:jira-service-management
//   GET  /rest/api/3/issue/createmeta/{key}/issuetypes                  read:jira-work
// Docs note: a request type created via the API has no request-type group, so it is NOT visible on
// the customer portal until an admin adds it to a group; team-managed service projects use work
// types instead of this endpoint. Hence we create a company-managed service project.

import { route } from '@forge/api';
import { jira, errorText, ok, warn, fail, info } from './http.js';
import { updateSetup } from './config.js';

export const JSM_PROJECT = { key: 'CREF', name: 'Constellate Referrals' };
export const REQUEST_TYPE_NAME = 'Evaluation referral';
const JSM_TEMPLATES = [
  'com.atlassian.servicedesk:company-managed-general-service-project',
  'com.atlassian.servicedesk:simplified-external-service-desk',
  'com.atlassian.servicedesk:simplified-it-service-management',
];

export function jsmChecklist(projectKey) {
  return [
    `Open the "${JSM_PROJECT.name}" service space → Settings → Request types.`,
    `Create (or open) the request type "${REQUEST_TYPE_NAME}" and add it to a portal group so it shows on the help center.`,
    'Fields: Summary ("Synthetic referral — SYN-00xx"), Description (reason for referral). Do not collect real names.',
    `New referrals create a case plus four child items in ${projectKey} (Constellate referral trigger).`,
    'JSM is optional for the judged demo path: "Load synthetic demo data" creates the same cases directly.',
  ];
}

async function findServiceDesk(projectKey) {
  const res = await jira(route`/rest/servicedeskapi/servicedesk?limit=100`);
  if (!res.ok) return { ok: false, error: errorText(res), status: res.status };
  const desk = (res.data?.values || []).find((d) => d.projectKey === projectKey || d.projectName === JSM_PROJECT.name);
  return { ok: true, desk: desk || null };
}

export async function ensureJsm({ accountId, casesProjectKey }) {
  const lines = [];
  const warnings = [];
  let desk = null;

  const found = await findServiceDesk(JSM_PROJECT.key);
  if (!found.ok) {
    warnings.push(`Jira Service Management not reachable (${found.error}). Is JSM on this site?`);
  } else if (found.desk) {
    desk = found.desk;
    lines.push(ok(`Using service space ${desk.projectKey} "${desk.projectName}" (service desk ${desk.id}).`));
  } else {
    // Create the service project.
    let created = false;
    for (const tpl of JSM_TEMPLATES) {
      const res = await jira(route`/rest/api/3/project`, {
        method: 'POST',
        body: {
          key: JSM_PROJECT.key,
          name: JSM_PROJECT.name,
          description: 'Synthetic referral intake for the Constellate demo. Pseudonymous SYN- references only.',
          leadAccountId: accountId,
          projectTypeKey: 'service_desk',
          projectTemplateKey: tpl,
        },
      });
      if (res.ok) {
        lines.push(ok(`Created service space ${JSM_PROJECT.key} "${JSM_PROJECT.name}" (${tpl.split(':')[1]}).`));
        created = true;
        break;
      }
      lines.push(info(`Template ${tpl.split(':')[1]} not usable: ${errorText(res)}`));
      if (res.status === 401 || res.status === 403) break;
    }
    if (!created) warnings.push('Could not create the JSM service space automatically.');
    else {
      const again = await findServiceDesk(JSM_PROJECT.key);
      desk = again.desk || null;
      if (!desk) warnings.push('Service space created but the service desk is not visible yet; press the button again shortly.');
    }
  }

  let requestType = null;
  if (desk) {
    const rts = await jira(route`/rest/servicedeskapi/servicedesk/${desk.id}/requesttype?searchQuery=${REQUEST_TYPE_NAME}&limit=50`);
    requestType = rts.ok ? (rts.data?.values || []).find((r) => r.name === REQUEST_TYPE_NAME) || null : null;
    if (requestType) {
      lines.push(ok(`Request type "${REQUEST_TYPE_NAME}" exists (id ${requestType.id}).`));
    } else {
      const meta = await jira(route`/rest/api/3/issue/createmeta/${desk.projectKey}/issuetypes?maxResults=50`);
      const types = meta.data?.issueTypes || meta.data?.values || [];
      const base =
        types.find((t) => !t.subtask && /service request|request|task/i.test(t.name)) || types.find((t) => !t.subtask);
      if (!base) {
        warnings.push('No work type available to base the request type on.');
      } else {
        const res = await jira(route`/rest/servicedeskapi/servicedesk/${desk.id}/requesttype`, {
          method: 'POST',
          // The JSM request-type create endpoint is marked experimental and returns 412 without this opt-in header.
          headers: { 'X-ExperimentalApi': 'opt-in' },
          body: {
            name: REQUEST_TYPE_NAME,
            description: 'Synthetic evaluation referral for the Constellate demo.',
            helpText: 'Synthetic demo only. Use a pseudonymous reference such as SYN-0009; never enter real names.',
            issueTypeId: String(base.id),
          },
        });
        if (res.ok) {
          requestType = res.data;
          lines.push(ok(`Created request type "${REQUEST_TYPE_NAME}" (id ${requestType?.id}, based on ${base.name}).`));
          warnings.push('Request types created by the API are hidden from the portal until added to a portal group.');
        } else {
          warnings.push(`Could not create request type: ${errorText(res)}`);
        }
      }
    }
  }

  const done = !!(desk && requestType);
  warnings.forEach((w) => lines.push(warn(w)));
  const checklist = jsmChecklist(casesProjectKey);
  await updateSetup(
    {
      jsm: {
        projectKey: desk?.projectKey || null,
        serviceDeskId: desk?.id || null,
        requestTypeId: requestType?.id || null,
        requestTypeName: REQUEST_TYPE_NAME,
        automated: done,
      },
      jsmChecklist: checklist,
    },
    { step: 'jsm', warnings }
  );
  if (!done) lines.push(fail('JSM intake is not fully configured; see the checklist. This does not block the demo.'));
  return { ok: done, lines, checklist };
}
