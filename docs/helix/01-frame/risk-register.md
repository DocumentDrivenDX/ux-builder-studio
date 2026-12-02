---
ddx:
  id: risk-register
  authoring:
    home: repo
  links:
    - prd
---

# Risk Register

**Last Updated**: 2026-12-02
**Risk Owner**: operator to assign

> Backfilled from the PRD's risk table, ADR-002 and what was observed when the
> studio was first deployed. Probability and impact are the operator's to
> confirm; the scores below are stated as inference.

## Summary

- **Critical Risks**: 0
- **High Risks**: 3
- **Medium Risks**: 2
- **Low Risks**: 0
- **Overall Risk Level**: High (inferred)

## Diagram

![Where the risks sit](../visuals/risk-map.svg)

*Which risks are both likely and costly?* [Text version](../visuals/risk-map.md) · [Source](../visuals/src/risk-map.json)

## Risk Scoring

Probability and impact use the HELIX 1 to 5 scale (score = probability × impact; 12 to 19 is High, 6 to 11 Medium).

## Active Risks

### RISK-001: The agent worker takes one model, so per-person model credentials need a change upstream
**Category**: Technical
**Status**: Mitigating (a per-turn `modelFactory` is proposed upstream in `@ouispec/agent-worker`, wesreid/oui#124; the studio side is branch `fix/model-as-signed-in-user`, PR 2; neither is in this repository)
**Owner**: operator to assign

**Description**: Without a per-turn model, the Databricks model cannot be called as the person (ADR-002); it is refused or falls to the app's principal.

**Assessment** (inference):
- **Probability**: 4 - it blocks until a release lands
- **Impact**: 4 - the App Expert does not work in the deployed studio
- **Risk Score**: 16
- **Response**: Mitigate

**Triggers**: the worker release is not published; the deploy check requires the serving scope before it is granted.

**Mitigation**:
- **Preventive**: land the worker release, bump the dependency, grant the scope in the platform layer, then deploy.
- **Contingency**: keep the Databricks model refused on every turn rather than using the principal.

**Review**: each worker release

---

### RISK-002: The platform side is created outside this repository and can drift from what the deploy script checks
**Category**: Technical
**Status**: Open
**Owner**: operator to assign

**Description**: Resources and scopes are managed elsewhere; the deploy script can only detect drift at deploy time.

**Assessment** (inference): Probability 3, Impact 3, Score 9 (Medium). **Response**: Mitigate

**Mitigation**:
- **Preventive**: declare the resources and scopes here (`databricks.yml`, proposed).
- **Contingency**: the deploy check fails naming the missing item.

---

### RISK-003: Failures are not logged
**Category**: Technical
**Status**: Open
**Owner**: operator to assign

**Description**: Model errors are shown as a banner only; there is no browser error capture. A failure like "Forbidden" was found only by use.

**Assessment** (inference): Probability 4, Impact 3, Score 12 (High). **Response**: Mitigate

**Mitigation**:
- **Preventive**: log model failures on the server with person and turn; capture browser errors.
- **Contingency**: read the app's platform logs.

---

### RISK-004: The service principal is used for more than maintenance
**Category**: Compliance
**Status**: Open
**Owner**: operator to assign

**Description**: Secret writes and the Lakebase connection still use the app's principal. Until ADR-002's list is accepted and enforced, new code can add more.

**Assessment** (inference): Probability 3, Impact 4, Score 12 (High). **Response**: Mitigate

**Mitigation**:
- **Preventive**: accept the list; add a check that fails on `serviceToken()` outside it.

---

### RISK-005: The vendored ux-builder is patched and pinned
**Category**: External
**Status**: Monitoring
**Owner**: operator to assign

**Description**: The studio depends on a submodule with four patches in two files: one carries ux-builder's open pull requests #80 to #83, the other the studio's own changes (`README.md`). Moving to a newer commit can break a patch.

**Assessment** (inference): Probability 3, Impact 3, Score 9 (Medium). **Response**: Accept and monitor

**Mitigation**:
- **Preventive**: delete each patch in the commit that moves past it.

## Closed Risks

| ID | Risk | Resolution | Date | Lessons Learned |
|----|------|------------|------|-----------------|

## Escalation Criteria

Escalate when a risk score reaches 20, or a mitigation fails.
