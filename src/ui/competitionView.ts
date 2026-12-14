import { getFormationById, getFormationsByMode } from '../data/formations';
import { getAllTeams, getTeamById, TEAMS } from '../data/teams';
import {
  CompetitionFixture,
  CompetitionSave,
  CompetitionType,
  LeagueDivision,
  PRESET_TIERED_LEAGUE_ID,
  buildInitialDivisions,
  computeLeagueStandings,
  computePromotionMovements,
  createCompetition,
  createPresetTieredLeague,
  deleteCompetition,
  getActiveUserFixture,
  getCompetitionDivisions,
  getEffectivePromoteCount,
  getTeamDivision,
  getTopAssisters,
  getTopScorers,
  loadCompetitions,
  simulateCurrentRound,
  startNextSeason,
  upsertCompetition,
} from '../game/competition';
import { Difficulty, PitchMode } from '../game/types';
import { resolveMatchKits } from '../game/kitClash';
import { ICONS, renderJerseyCrestSVG } from './icons';

export interface StartCompetitionMatchPayload {
  comp: CompetitionSave;
  fixture: CompetitionFixture;
  homeFormationId: string;
  awayFormationId: string;
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class CompetitionView {
  private root: HTMLElement;
  private onBackLobby: () => void;
  private onStartMatch: (payload: StartCompetitionMatchPayload) => void;
  private onOpenBuilder: () => void;

  private activeCompId: string;
  private activeTab: 'main' | 'fixtures' | 'leaders' | 'history' = 'main';
  private selectedRound = 0;
  private selectedDivisionId = '';
  private fixtureDivisionFilter = 'all';
  private userHomeFormId = '';
  private userAwayFormId = '';

  // Create Competition Modal state
  private showCreateModal = false;
  private draftType: CompetitionType = 'league';
  private draftName = '校园升降级联赛';
  private draftMode: PitchMode = '11v11';
  private draftDoubleRound = false;
  private draftDifficulty: Difficulty = 'varsity';
  private draftHalfSec = 120;
  private draftTeamIds: string[] = TEAMS.map((t) => t.id);
  private draftUserTeamId: string = 'computer-sci';
  private draftDivisionCount = 2;
  private draftPromoteCount = 2;
  private draftSeedByRating = true;
  private draftCustomDivisions: LeagueDivision[] | null = null;
  private draftError = '';

  constructor(
    root: HTMLElement,
    onBackLobby: () => void,
    onStartMatch: (payload: StartCompetitionMatchPayload) => void,
    onOpenBuilder: () => void,
    initialCompId?: string
  ) {
    this.root = root;
    this.onBackLobby = onBackLobby;
    this.onStartMatch = onStartMatch;
    this.onOpenBuilder = onOpenBuilder;

    const list = loadCompetitions();
    this.activeCompId =
      initialCompId && list.some((c) => c.id === initialCompId) ? initialCompId : list[0].id;
    const comp = this.getActiveComp();
    this.selectedRound = comp.currentRound;
    this.syncDefaultDivision(comp);
  }

  private getActiveComp(): CompetitionSave {
    const list = loadCompetitions();
    return list.find((c) => c.id === this.activeCompId) ?? list[0];
  }

  private getTeamSafe(id: string) {
    return getAllTeams().find((t) => t.id === id) ?? getTeamById(id);
  }

  private syncDefaultDivision(comp: CompetitionSave) {
    if (comp.type !== 'league') {
      this.selectedDivisionId = '';
      this.fixtureDivisionFilter = 'all';
      return;
    }
    const divs = getCompetitionDivisions(comp);
    if (!divs.some((d) => d.id === this.selectedDivisionId)) {
      const myDiv = getTeamDivision(comp, comp.userTeamId);
      this.selectedDivisionId = myDiv?.id ?? divs[0]?.id ?? '';
    }
    if (
      this.fixtureDivisionFilter !== 'all' &&
      !divs.some((d) => d.id === this.fixtureDivisionFilter)
    ) {
      this.fixtureDivisionFilter = 'all';
    }
  }

  private getDraftDivisions(): LeagueDivision[] {
    if (this.draftCustomDivisions) {
      const selectedSet = new Set(this.draftTeamIds);
      const valid = this.draftCustomDivisions.map((d) => ({
        ...d,
        teamIds: d.teamIds.filter((id) => selectedSet.has(id)),
      }));
      const covered = new Set(valid.flatMap((d) => d.teamIds));
      const missing = this.draftTeamIds.filter((id) => !covered.has(id));
      if (valid.length === this.draftDivisionCount && missing.length === 0) {
        return valid;
      }
    }
    return buildInitialDivisions(
      this.draftTeamIds,
      this.draftDivisionCount,
      this.draftSeedByRating
    );
  }

  public render() {
    const list = loadCompetitions();
    const comp = this.getActiveComp();
    this.activeCompId = comp.id;
    this.syncDefaultDivision(comp);

    if (this.selectedRound >= comp.totalRounds) {
      this.selectedRound = Math.max(0, comp.totalRounds - 1);
    }

    const activeFix = getActiveUserFixture(comp);
    const formations = getFormationsByMode(comp.mode);

    if (activeFix) {
      const hTeam = this.getTeamSafe(activeFix.homeTeamId);
      const aTeam = this.getTeamSafe(activeFix.awayTeamId);
      const defH = comp.mode === '11v11' ? hTeam.defaultFormation11 : hTeam.defaultFormation8;
      const defA = comp.mode === '11v11' ? aTeam.defaultFormation11 : aTeam.defaultFormation8;
      if (!formations.some((f) => f.id === this.userHomeFormId)) this.userHomeFormId = defH;
      if (!formations.some((f) => f.id === this.userAwayFormId)) this.userAwayFormId = defA;
    }

    const divs = comp.type === 'league' ? getCompetitionDivisions(comp) : [];
    const mainTabLabel = comp.type === 'league' ? '积分榜' : '淘汰赛对阵';
    const seasonNum = comp.season ?? 1;
    const historyCount = comp.seasonHistory?.length ?? 0;

    this.root.innerHTML = `
      <div class="lobby-wrap">
        <header class="m3-topbar">
          <div class="brand-lockup">
            <button type="button" class="m3-icon-btn" id="btn-comp-back" title="返回大厅">${ICONS.back}</button>
            <div class="brand-text">
              <h1>赛事中心</h1>
              <span>多级升降级联赛 · 多赛季延续与杯赛淘汰制</span>
            </div>
          </div>

          <div class="topbar-actions">
            <select class="m3-select" id="sel-comp-switch" style="max-width:240px;font-weight:600">
              ${list
                .map(
                  (c) =>
                    `<option value="${c.id}" ${c.id === comp.id ? 'selected' : ''}>${c.type === 'league' ? '联赛' : '杯赛'} · ${esc(c.name)} (S${c.season ?? 1})</option>`
                )
                .join('')}
            </select>
            <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-comp-new">
              ${ICONS.plus} 新建赛事
            </button>
            <button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" id="btn-comp-builder">
              ${ICONS.edit} 自建球队
            </button>
            <button type="button" class="m3-icon-btn sm" id="btn-comp-del" title="删除当前赛事">${ICONS.trash}</button>
          </div>
        </header>

        <main class="comp-shell">
          ${this.renderHeroHTML(comp, activeFix)}

          <div class="comp-tabs-bar">
            <div class="m3-segmented">
              <button type="button" class="m3-seg-btn ${this.activeTab === 'main' ? 'active' : ''}" data-comp-tab="main">${mainTabLabel}</button>
              <button type="button" class="m3-seg-btn ${this.activeTab === 'fixtures' ? 'active' : ''}" data-comp-tab="fixtures">赛程与赛果</button>
              <button type="button" class="m3-seg-btn ${this.activeTab === 'leaders' ? 'active' : ''}" data-comp-tab="leaders">射手 / 助攻榜</button>
              <button type="button" class="m3-seg-btn ${this.activeTab === 'history' ? 'active' : ''}" data-comp-tab="history">历届荣誉${historyCount > 0 ? ` (${historyCount})` : ''}</button>
            </div>
            <div class="comp-meta-chips">
              <span class="m3-chip" style="font-weight:700">第 ${seasonNum} 赛季</span>
              <span class="m3-chip">${comp.mode === '11v11' ? '十一人制' : '八人制'}</span>
              <span class="m3-chip">${comp.teamIds.length} 支球队</span>
              ${
                divs.length >= 2
                  ? `<span class="m3-chip">${divs.length} 级升降级（升${comp.promoteCount ?? 1}降${comp.promoteCount ?? 1}）</span>`
                  : ''
              }
              ${
                comp.userTeamId
                  ? `<span class="m3-chip" style="background:var(--md-primary-container);color:var(--md-on-primary-container)">我的球队：${esc(this.getTeamSafe(comp.userTeamId).shortName)}${
                      divs.length >= 2 && getTeamDivision(comp, comp.userTeamId)
                        ? ` · ${esc(getTeamDivision(comp, comp.userTeamId)!.name)}`
                        : ''
                    }</span>`
                  : `<span class="m3-chip">观战模拟</span>`
              }
            </div>
          </div>

          <section class="m3-panel comp-content-panel">
            ${
              this.activeTab === 'main'
                ? comp.type === 'league'
                  ? this.renderStandingsHTML(comp)
                  : this.renderCupBracketHTML(comp)
                : this.activeTab === 'fixtures'
                ? this.renderFixturesHTML(comp)
                : this.activeTab === 'leaders'
                ? this.renderLeadersHTML(comp)
                : this.renderHistoryHTML(comp)
            }
          </section>
        </main>
      </div>
      ${this.showCreateModal ? this.renderCreateModalHTML() : ''}
    `;

    this.bindEvents(comp, activeFix);
  }

  private renderHeroHTML(comp: CompetitionSave, activeFix: CompetitionFixture | null): string {
    const seasonNum = comp.season ?? 1;
    if (comp.finished) {
      const champ = comp.championTeamId ? this.getTeamSafe(comp.championTeamId) : null;
      const topScorer = getTopScorers(comp, 1)[0];
      const topAssist = getTopAssisters(comp, 1)[0];
      const divs = comp.type === 'league' ? getCompetitionDivisions(comp) : [];
      const movements = comp.type === 'league' ? computePromotionMovements(comp) : [];
      const divChampChips =
        divs.length >= 2
          ? divs
              .map((d) => {
                const top = computeLeagueStandings(comp, d.id)[0];
                if (!top) return '';
                const t = this.getTeamSafe(top.teamId);
                return `<span class="m3-chip">${esc(d.name)}冠军：${esc(t.shortName)}</span>`;
              })
              .join('')
          : '';
      const moveSummary =
        movements.length > 0
          ? `<div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px">${movements
              .map((m) => {
                const t = this.getTeamSafe(m.teamId);
                return `<span class="zone-badge ${m.direction === 'up' ? 'promote' : 'relegate'}" style="margin-left:0">${m.direction === 'up' ? '↑ 升级' : '↓ 降级'} ${esc(t.shortName)} → ${esc(m.toDivisionName)}</span>`;
              })
              .join('')}</div>`
          : '';

      return `
        <section class="comp-hero-card finished">
          <div class="comp-champ-left">
            <div class="comp-trophy-badge">${ICONS.trophy}</div>
            ${champ ? renderJerseyCrestSVG(champ.kit, champ.badgeText, 48) : ''}
            <div>
              <div class="muted-note">${esc(comp.name)} · 第 ${seasonNum} 赛季完赛</div>
              <h2 class="comp-champ-title">${champ ? `${esc(champ.name)} 夺冠` : '赛事结束'}</h2>
              <div class="comp-awards-row">
                ${divChampChips}
                ${topScorer ? `<span class="m3-chip">金靴：${esc(topScorer.playerName)}（${topScorer.goals}球）</span>` : ''}
                ${topAssist ? `<span class="m3-chip">助攻王：${esc(topAssist.playerName)}（${topAssist.assists}助）</span>` : ''}
              </div>
              ${moveSummary}
            </div>
          </div>
          <div class="comp-hero-actions">
            <button type="button" class="m3-btn m3-btn-filled" id="btn-comp-next-season">
              ${ICONS.play} 进入第 ${seasonNum + 1} 赛季${movements.length > 0 ? '（执行升降级）' : ''}
            </button>
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-comp-new-hero">${ICONS.plus} 新建赛事</button>
          </div>
        </section>
      `;
    }

    if (!activeFix) {
      return `
        <section class="comp-hero-card">
          <div>
            <strong>${esc(comp.name)} · 第 ${seasonNum} 赛季</strong>
            <div class="muted-note">当前轮次暂无待赛场次</div>
          </div>
          <button type="button" class="m3-btn m3-btn-filled" id="btn-comp-sim-round">推进下一轮</button>
        </section>
      `;
    }

    const hTeam = this.getTeamSafe(activeFix.homeTeamId);
    const aTeam = this.getTeamSafe(activeFix.awayTeamId);
    const compKits = resolveMatchKits(hTeam.kit, aTeam.kit);
    const isUserInMatch =
      comp.userTeamId !== null &&
      (activeFix.homeTeamId === comp.userTeamId || activeFix.awayTeamId === comp.userTeamId);
    const userIsHome = comp.userTeamId === activeFix.homeTeamId;
    const forms = getFormationsByMode(comp.mode);
    const activeFormId = userIsHome ? this.userHomeFormId : this.userAwayFormId;
    const fixDiv =
      comp.type === 'league' && activeFix.divisionId
        ? getCompetitionDivisions(comp).find((d) => d.id === activeFix.divisionId)
        : null;

    return `
      <section class="comp-hero-card">
        <div class="comp-next-info">
          <div class="comp-round-pill">
            ${ICONS.trophy} ${esc(comp.name)} · S${seasonNum}${fixDiv && getCompetitionDivisions(comp).length >= 2 ? ` · ${esc(fixDiv.name)}` : ''} · ${esc(activeFix.roundLabel)}（${comp.currentRound + 1}/${comp.totalRounds}）
          </div>
          <div class="comp-matchup-row">
            <div class="comp-team-side">
              ${renderJerseyCrestSVG(compKits.homeKit, hTeam.badgeText, 40)}
              <div>
                <div class="comp-team-name">
                  ${esc(hTeam.name)}
                  ${comp.userTeamId === hTeam.id ? '<span class="custom-tag">我</span>' : ''}
                </div>
                <div class="muted-note">主队 · 均分 ${hTeam.avgOvr}</div>
              </div>
            </div>
            <div class="comp-vs-badge">VS</div>
            <div class="comp-team-side away">
              <div style="text-align:right">
                <div class="comp-team-name">
                  ${comp.userTeamId === aTeam.id ? '<span class="custom-tag">我</span> ' : ''}${esc(aTeam.name)}
                  ${compKits.awaySwapped ? '<span class="custom-tag">客场服</span>' : ''}
                </div>
                <div class="muted-note">客队 · 均分 ${aTeam.avgOvr}</div>
              </div>
              ${renderJerseyCrestSVG(compKits.awayKit, aTeam.badgeText, 40)}
            </div>
          </div>
        </div>

        <div class="comp-hero-actions">
          ${
            isUserInMatch
              ? `
            <select class="m3-select" id="sel-comp-user-form" title="选择本场阵型" style="padding:7px 10px">
              ${forms.map((f) => `<option value="${f.id}" ${f.id === activeFormId ? 'selected' : ''}>阵型 ${f.name}</option>`).join('')}
            </select>
          `
              : `<span class="muted-note">${comp.userTeamId ? '本轮轮空 / 已出局' : '观战焦点战'}</span>`
          }
          <button type="button" class="m3-btn m3-btn-tonal" id="btn-comp-sim-round">模拟本轮</button>
          <button type="button" class="m3-btn m3-btn-filled" id="btn-comp-play-match">
            ${ICONS.play} ${isUserInMatch ? '开始比赛' : '观战本场'}
          </button>
        </div>
      </section>
    `;
  }

  private renderStandingsHTML(comp: CompetitionSave): string {
    const divs = getCompetitionDivisions(comp);
    const activeDiv = divs.find((d) => d.id === this.selectedDivisionId) ?? divs[0];
    const divIdx = divs.findIndex((d) => d.id === activeDiv.id);
    const rows = computeLeagueStandings(comp, activeDiv.id);

    const configured = comp.promoteCount ?? 1;
    const promoteSlots =
      divIdx > 0
        ? getEffectivePromoteCount(divs[divIdx - 1].teamIds.length, activeDiv.teamIds.length, configured)
        : 0;
    const relegateSlots =
      divIdx < divs.length - 1
        ? getEffectivePromoteCount(activeDiv.teamIds.length, divs[divIdx + 1].teamIds.length, configured)
        : 0;

    const divTabsHtml =
      divs.length >= 2
        ? `
      <div class="div-tabs-bar">
        ${divs
          .map((d) => {
            const hasMine = comp.userTeamId !== null && d.teamIds.includes(comp.userTeamId);
            return `
            <button type="button" class="div-tab-btn ${d.id === activeDiv.id ? 'active' : ''}" data-pick-div="${d.id}">
              <span>${esc(d.name)}</span>
              <span style="opacity:0.78;font-size:11px">(${d.teamIds.length}队)</span>
              ${hasMine ? '<span class="custom-tag">我</span>' : ''}
            </button>
          `;
          })
          .join('')}
      </div>
    `
        : '';

    const lastMoves = comp.lastSeasonMovements ?? [];
    const moveBannerHtml =
      lastMoves.length > 0 && comp.currentRound <= 2
        ? `
      <div class="movement-banner">
        <strong>第 ${(comp.season ?? 1) - 1} 赛季升降级变动：</strong>
        ${lastMoves
          .map((m) => {
            const t = this.getTeamSafe(m.teamId);
            return `<span class="zone-badge ${m.direction === 'up' ? 'promote' : 'relegate'}" style="margin-left:0">${m.direction === 'up' ? '↑' : '↓'} ${esc(t.shortName)} → ${esc(m.toDivisionName)}</span>`;
          })
          .join('')}
      </div>
    `
        : '';

    return `
      ${moveBannerHtml}
      ${divTabsHtml}
      <div class="comp-table-wrap">
        <table class="squad-table comp-standings-table">
          <thead>
            <tr>
              <th>#</th>
              <th>球队</th>
              <th>赛</th>
              <th>胜</th>
              <th>平</th>
              <th>负</th>
              <th>进/失</th>
              <th>净胜</th>
              <th>近况</th>
              <th>积分</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((r, idx) => {
                const t = this.getTeamSafe(r.teamId);
                const isMine = r.teamId === comp.userTeamId;
                const isPromote = promoteSlots > 0 && idx < promoteSlots;
                const isRelegate = relegateSlots > 0 && idx >= rows.length - relegateSlots;
                const rankCls = idx === 0 ? 'rank-first' : idx < 3 ? 'rank-top' : '';
                const rowZoneCls = isPromote
                  ? 'zone-row-promote'
                  : isRelegate
                  ? 'zone-row-relegate'
                  : '';
                const zoneTag = isPromote
                  ? '<span class="zone-badge promote">↑ 升级区</span>'
                  : isRelegate
                  ? '<span class="zone-badge relegate">↓ 降级区</span>'
                  : '';
                const formHtml =
                  r.form.length > 0
                    ? r.form
                        .map(
                          (res) =>
                            `<span class="form-dot form-${res.toLowerCase()}">${res === 'W' ? '胜' : res === 'D' ? '平' : '负'}</span>`
                        )
                        .join('')
                    : '<span class="muted-note">-</span>';
                return `
                <tr class="${isMine ? 'comp-my-row' : ''} ${rowZoneCls}">
                  <td><span class="rank-pill ${rankCls}">${idx + 1}</span></td>
                  <td>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      ${renderJerseyCrestSVG(t.kit, t.badgeText, 26)}
                      <span style="font-weight:700">${esc(t.name)}</span>
                      ${isMine ? '<span class="custom-tag">我</span>' : ''}
                      ${zoneTag}
                    </div>
                  </td>
                  <td>${r.played}</td>
                  <td>${r.won}</td>
                  <td>${r.drawn}</td>
                  <td>${r.lost}</td>
                  <td>${r.gf} / ${r.ga}</td>
                  <td>${r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                  <td><div class="form-row">${formHtml}</div></td>
                  <td><strong style="font-size:14px;color:var(--md-primary)">${r.points}</strong></td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
      ${
        divs.length >= 2
          ? `
        <div class="div-legend">
          ${promoteSlots > 0 ? `<span><span class="zone-badge promote" style="margin:0 4px 0 0">↑ 升级区</span>前 ${promoteSlots} 名下赛季升入 ${esc(divs[divIdx - 1].name)}</span>` : ''}
          ${relegateSlots > 0 ? `<span><span class="zone-badge relegate" style="margin:0 4px 0 0">↓ 降级区</span>后 ${relegateSlots} 名下赛季降入 ${esc(divs[divIdx + 1].name)}</span>` : ''}
          <span>赛季完赛后可一键进入下一赛季自动完成升降级。</span>
        </div>
      `
          : ''
      }
    `;
  }

  private renderCupBracketHTML(comp: CompetitionSave): string {
    const cols: string[] = [];
    for (let r = 0; r < comp.totalRounds; r++) {
      const roundMatches = comp.fixtures.filter((f) => f.roundIndex === r);
      const expectedCount = Math.max(1, Math.round(comp.teamIds.length / Math.pow(2, r + 1)));
      const label =
        roundMatches[0]?.roundLabel ??
        (expectedCount === 1
          ? '决赛'
          : expectedCount === 2
          ? '半决赛'
          : expectedCount === 4
          ? '1/4 决赛'
          : expectedCount === 8
          ? '1/8 决赛'
          : `${expectedCount * 2} 强赛`);

      const cards: string[] = [];
      for (let i = 0; i < expectedCount; i++) {
        const f = roundMatches[i];
        if (!f) {
          cards.push(`
            <div class="bracket-card pending">
              <div class="bk-row"><span class="muted-note">待定</span><span>-</span></div>
              <div class="bk-row"><span class="muted-note">待定</span><span>-</span></div>
            </div>
          `);
        } else {
          const ht = this.getTeamSafe(f.homeTeamId);
          const at = this.getTeamSafe(f.awayTeamId);
          const hWin = f.played && f.winnerId === f.homeTeamId;
          const aWin = f.played && f.winnerId === f.awayTeamId;
          const penText =
            f.played && f.penHome !== undefined && f.penAway !== undefined
              ? `<div class="bk-pen">点球 ${f.penHome} : ${f.penAway}</div>`
              : '';
          cards.push(`
            <div class="bracket-card ${!f.played && r === comp.currentRound ? 'current' : ''}">
              <div class="bk-row ${hWin ? 'winner' : ''} ${f.homeTeamId === comp.userTeamId ? 'mine' : ''}">
                <span class="bk-team">${renderJerseyCrestSVG(ht.kit, ht.badgeText, 20)} ${esc(ht.shortName)}</span>
                <strong>${f.played ? f.homeScore : '-'}</strong>
              </div>
              <div class="bk-row ${aWin ? 'winner' : ''} ${f.awayTeamId === comp.userTeamId ? 'mine' : ''}">
                <span class="bk-team">${renderJerseyCrestSVG(at.kit, at.badgeText, 20)} ${esc(at.shortName)}</span>
                <strong>${f.played ? f.awayScore : '-'}</strong>
              </div>
              ${penText}
            </div>
          `);
        }
      }

      cols.push(`
        <div class="bracket-col">
          <div class="bracket-col-title">${label}</div>
          <div class="bracket-col-cards">${cards.join('')}</div>
        </div>
      `);
    }

    return `<div class="bracket-wrap">${cols.join('')}</div>`;
  }

  private renderFixturesHTML(comp: CompetitionSave): string {
    const divs = comp.type === 'league' ? getCompetitionDivisions(comp) : [];
    const divNameMap = new Map(divs.map((d) => [d.id, d.name]));

    const divFilterHtml =
      divs.length >= 2
        ? `
      <div class="div-tabs-bar">
        <button type="button" class="div-tab-btn ${this.fixtureDivisionFilter === 'all' ? 'active' : ''}" data-fix-div="all">全部组</button>
        ${divs
          .map(
            (d) =>
              `<button type="button" class="div-tab-btn ${this.fixtureDivisionFilter === d.id ? 'active' : ''}" data-fix-div="${d.id}">${esc(d.name)}</button>`
          )
          .join('')}
      </div>
    `
        : '';

    const roundBtns: string[] = [];
    for (let r = 0; r < comp.totalRounds; r++) {
      const sample = comp.fixtures.find((f) => f.roundIndex === r);
      const label = sample ? sample.roundLabel : `第 ${r + 1} 轮`;
      roundBtns.push(
        `<button type="button" class="m3-chip-btn ${this.selectedRound === r ? 'selected' : ''}" data-pick-round="${r}">${label}</button>`
      );
    }

    const list = comp.fixtures.filter(
      (f) =>
        f.roundIndex === this.selectedRound &&
        (this.fixtureDivisionFilter === 'all' || f.divisionId === this.fixtureDivisionFilter)
    );
    const itemsHtml =
      list.length === 0
        ? `<div class="note-box" style="text-align:center">该轮次暂无对阵（可能该组轮次较少或尚未产生淘汰赛对阵）。</div>`
        : list
            .map((f) => {
              const ht = this.getTeamSafe(f.homeTeamId);
              const at = this.getTeamSafe(f.awayTeamId);
              const isMine = f.homeTeamId === comp.userTeamId || f.awayTeamId === comp.userTeamId;
              const divTag =
                divs.length >= 2 && f.divisionId && divNameMap.has(f.divisionId)
                  ? `<span class="m3-chip" style="font-size:10.5px;padding:1px 7px;margin-bottom:4px">${esc(divNameMap.get(f.divisionId)!)}</span>`
                  : '';
              const scorerSummary =
                f.played && f.goals.length > 0
                  ? `<div class="fix-scorers">${f.goals
                      .map((g) => `${g.minute}' ${esc(g.scorerName)}${g.isOwnGoal ? '(乌龙)' : ''}`)
                      .join(' · ')}</div>`
                  : '';
              const scoreText = f.played
                ? `${f.homeScore} : ${f.awayScore}${
                    f.penHome !== undefined ? ` (点 ${f.penHome}-${f.penAway})` : ''
                  }`
                : '未开赛';
              return `
                <div class="fixture-item ${isMine ? 'mine' : ''}">
                  ${divTag}
                  <div class="fix-row">
                    <div class="fix-team home">
                      <span>${esc(ht.name)}</span>
                      ${renderJerseyCrestSVG(ht.kit, ht.badgeText, 26)}
                    </div>
                    <div class="fix-score ${f.played ? 'played' : ''}">${scoreText}</div>
                    <div class="fix-team away">
                      ${renderJerseyCrestSVG(at.kit, at.badgeText, 26)}
                      <span>${esc(at.name)}</span>
                    </div>
                  </div>
                  ${scorerSummary}
                </div>
              `;
            })
            .join('');

    return `
      ${divFilterHtml}
      <div class="round-chips-bar">${roundBtns.join('')}</div>
      <div class="fixtures-list">${itemsHtml}</div>
    `;
  }

  private renderLeadersHTML(comp: CompetitionSave): string {
    const scorers = getTopScorers(comp, 15);
    const assisters = getTopAssisters(comp, 15);

    const renderList = (items: typeof scorers, mode: 'goals' | 'assists') => {
      if (items.length === 0) {
        return `<div class="note-box" style="text-align:center">暂无数据，完成比赛后自动统计</div>`;
      }
      return `
        <table class="squad-table">
          <thead>
            <tr>
              <th>#</th>
              <th>球员</th>
              <th>球队</th>
              <th>${mode === 'goals' ? '进球' : '助攻'}</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (it, idx) => `
              <tr>
                <td><span class="rank-pill ${idx === 0 ? 'rank-first' : ''}">${idx + 1}</span></td>
                <td><strong>#${it.playerNumber} ${esc(it.playerName)}</strong></td>
                <td class="muted-note">${esc(it.teamShortName)}</td>
                <td><strong style="color:var(--md-primary)">${mode === 'goals' ? it.goals : it.assists}</strong></td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      `;
    };

    return `
      <div class="leaders-grid">
        <div class="leader-card">
          <h3>第 ${comp.season ?? 1} 赛季射手榜</h3>
          ${renderList(scorers, 'goals')}
        </div>
        <div class="leader-card">
          <h3>第 ${comp.season ?? 1} 赛季助攻榜</h3>
          ${renderList(assisters, 'assists')}
        </div>
      </div>
    `;
  }

  private renderHistoryHTML(comp: CompetitionSave): string {
    const hist = comp.seasonHistory ?? [];
    if (hist.length === 0) {
      return `
        <div class="note-box" style="text-align:center;padding:24px">
          暂无往届归档记录。完成第 ${comp.season ?? 1} 赛季后点击「进入第 ${(comp.season ?? 1) + 1} 赛季」，本赛季的冠军、个人荣誉与升降级变动将自动收录于此！
        </div>
      `;
    }
    return `
      <div class="history-list">
        ${hist
          .map((h) => {
            const topChamp = h.topChampionTeamId ? this.getTeamSafe(h.topChampionTeamId) : null;
            return `
            <div class="history-card">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
                <div style="display:flex;align-items:center;gap:10px">
                  <span class="rank-pill rank-first">S${h.season}</span>
                  ${topChamp ? renderJerseyCrestSVG(topChamp.kit, topChamp.badgeText, 28) : ''}
                  <strong>第 ${h.season} 赛季 · ${topChamp ? `${esc(topChamp.name)} 夺冠` : '已完赛'}</strong>
                </div>
                ${
                  h.userTeamId && h.userRank
                    ? `<span class="m3-chip">我的成绩：${esc(h.userDivisionName ?? '')} 第 ${h.userRank} 名</span>`
                    : ''
                }
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${h.divisionChampions
                  .map((dc) => {
                    const t = this.getTeamSafe(dc.championTeamId);
                    return `<span class="m3-chip">${esc(dc.divisionName)}冠军：${esc(t.shortName)}</span>`;
                  })
                  .join('')}
                ${h.topScorer ? `<span class="m3-chip">金靴：${esc(h.topScorer.playerName)} (${esc(h.topScorer.teamShortName)} · ${h.topScorer.goals}球)</span>` : ''}
                ${h.topAssister ? `<span class="m3-chip">助攻王：${esc(h.topAssister.playerName)} (${esc(h.topAssister.teamShortName)} · ${h.topAssister.assists}助)</span>` : ''}
              </div>
              ${
                h.movements.length > 0
                  ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:2px">
                      ${h.movements
                        .map((m) => {
                          const t = this.getTeamSafe(m.teamId);
                          return `<span class="zone-badge ${m.direction === 'up' ? 'promote' : 'relegate'}" style="margin-left:0">${m.direction === 'up' ? '↑ 升入' : '↓ 降入'} ${esc(t.shortName)} → ${esc(m.toDivisionName)}</span>`;
                        })
                        .join('')}
                    </div>`
                  : ''
              }
            </div>
          `;
          })
          .join('')}
      </div>
    `;
  }

  private renderCreateModalHTML(): string {
    const allTeams = getAllTeams();
    const selectedSet = new Set(this.draftTeamIds);
    const selectedTeams = allTeams.filter((t) => selectedSet.has(t.id));
    if (this.draftUserTeamId && !selectedSet.has(this.draftUserTeamId)) {
      this.draftUserTeamId = selectedTeams[0]?.id ?? '';
    }

    const count = this.draftTeamIds.length;
    const validCupCounts = [4, 8, 16, 32];
    const maxDivs = Math.max(1, Math.min(6, Math.floor(count / 2)));
    if (this.draftDivisionCount > maxDivs) {
      this.draftDivisionCount = maxDivs;
      this.draftCustomDivisions = null;
    }

    const previewDivs =
      this.draftType === 'league' && count >= 4 ? this.getDraftDivisions() : [];
    const countValid =
      this.draftType === 'league'
        ? count >= 4 && previewDivs.every((d) => d.teamIds.length >= 2)
        : validCupCounts.includes(count);
    const hintText =
      this.draftType === 'league'
        ? `已选 ${count} 支（无人数上限，支持任意 ≥4 支球队，当前分 ${this.draftDivisionCount} 组）`
        : `已选 ${count} 支（杯赛淘汰赛需选 4、8、16 或 32 支球队）`;

    return `
      <div class="modal-backdrop" id="comp-create-backdrop">
        <div class="modal-card comp-create-card" style="max-width:760px">
          <div class="modal-header">
            <div class="modal-title">${ICONS.trophy} 新建联赛 / 杯赛</div>
            <button type="button" class="m3-icon-btn sm" id="btn-close-create">${ICONS.close}</button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <div class="m3-segmented">
              <button type="button" class="m3-seg-btn ${this.draftType === 'league' ? 'active' : ''}" data-draft-type="league">联赛（循环积分·升降级）</button>
              <button type="button" class="m3-seg-btn ${this.draftType === 'cup' ? 'active' : ''}" data-draft-type="cup">杯赛（淘汰赛）</button>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" id="btn-draft-tiered">
                恢复预设甲乙联赛 (甲10乙14)
              </button>
            </div>
          </div>

          <div class="form-grid-2">
            <label class="field-label">赛事名称
              <input class="m3-input" id="inp-draft-name" value="${esc(this.draftName)}" maxlength="24" />
            </label>
            <label class="field-label">我的操控球队
              <select class="m3-select" id="sel-draft-user-team">
                ${selectedTeams
                  .map(
                    (t) =>
                      `<option value="${t.id}" ${this.draftUserTeamId === t.id ? 'selected' : ''}>${esc(t.name)}${t.isCustom ? '（自建）' : ''}</option>`
                  )
                  .join('')}
                <option value="" ${this.draftUserTeamId === '' ? 'selected' : ''}>仅观战模拟</option>
              </select>
            </label>
          </div>

          <div class="form-grid-3">
            <label class="field-label">赛制
              <select class="m3-select" id="sel-draft-mode">
                <option value="11v11" ${this.draftMode === '11v11' ? 'selected' : ''}>十一人制</option>
                <option value="8v8" ${this.draftMode === '8v8' ? 'selected' : ''}>八人制</option>
              </select>
            </label>
            <label class="field-label">单场时长
              <select class="m3-select" id="sel-draft-dur">
                <option value="90" ${this.draftHalfSec === 90 ? 'selected' : ''}>3 分钟</option>
                <option value="120" ${this.draftHalfSec === 120 ? 'selected' : ''}>4 分钟</option>
                <option value="180" ${this.draftHalfSec === 180 ? 'selected' : ''}>6 分钟</option>
              </select>
            </label>
            <label class="field-label">电脑强度
              <select class="m3-select" id="sel-draft-diff">
                <option value="campus" ${this.draftDifficulty === 'campus' ? 'selected' : ''}>校园</option>
                <option value="varsity" ${this.draftDifficulty === 'varsity' ? 'selected' : ''}>校队</option>
                <option value="district" ${this.draftDifficulty === 'district' ? 'selected' : ''}>区队</option>
              </select>
            </label>
          </div>

          ${
            this.draftType === 'league'
              ? `
            <div class="form-grid-3">
              <label class="field-label">联赛分组（升降级）
                <select class="m3-select" id="sel-draft-divs">
                  ${Array.from({ length: maxDivs }, (_, i) => i + 1)
                    .map(
                      (n) =>
                        `<option value="${n}" ${this.draftDivisionCount === n ? 'selected' : ''}>${
                          n === 1
                            ? '1 组（单级联赛）'
                            : n === 2
                            ? '2 组（甲级 / 乙级）'
                            : n === 3
                            ? '3 组（超 / 甲 / 乙）'
                            : n === 4
                            ? '4 组（超 / 甲 / 乙 / 丙）'
                            : `${n} 级升降级联赛`
                        }</option>`
                    )
                    .join('')}
                </select>
              </label>
              <label class="field-label">每级升降级名额
                <select class="m3-select" id="sel-draft-promo" ${this.draftDivisionCount < 2 ? 'disabled' : ''}>
                  <option value="1" ${this.draftPromoteCount === 1 ? 'selected' : ''}>升 1 降 1</option>
                  <option value="2" ${this.draftPromoteCount === 2 ? 'selected' : ''}>升 2 降 2</option>
                  <option value="3" ${this.draftPromoteCount === 3 ? 'selected' : ''}>升 3 降 3</option>
                </select>
              </label>
              <label class="field-label">初始分档方式
                <select class="m3-select" id="sel-draft-seed" ${this.draftDivisionCount < 2 ? 'disabled' : ''}>
                  <option value="rating" ${this.draftSeedByRating ? 'selected' : ''}>按实力分级（强队进超级组）</option>
                  <option value="random" ${!this.draftSeedByRating ? 'selected' : ''}>随机抽签分组</option>
                </select>
              </label>
            </div>
            <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
              <input type="checkbox" id="chk-draft-double" ${this.draftDoubleRound ? 'checked' : ''} />
              主客场双循环赛制（每组内主客场各打一次）
            </label>
          `
              : ''
          }

          <div class="draft-teams-head">
            <strong style="font-size:13px;color:${countValid ? 'var(--md-primary)' : 'var(--md-error)'}">${hintText}</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" class="m3-chip-btn" id="btn-pick-all">全选全部 (${allTeams.length}队)</button>
              <button type="button" class="m3-chip-btn" id="btn-pick-preset10">预设 24 队</button>
              <button type="button" class="m3-chip-btn" id="btn-pick-cup8">随机 8 队</button>
              <button type="button" class="m3-chip-btn" id="btn-pick-custom">加入自建队</button>
              <button type="button" class="m3-chip-btn" id="btn-pick-clear">清空</button>
            </div>
          </div>

          <div class="draft-team-grid">
            ${allTeams
              .map((t) => {
                const picked = selectedSet.has(t.id);
                return `
                  <button type="button" class="draft-team-chip ${picked ? 'picked' : ''}" data-toggle-team="${t.id}">
                    ${renderJerseyCrestSVG(t.kit, t.badgeText, 24)}
                    <div style="text-align:left;min-width:0;flex:1">
                      <div style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                        ${esc(t.shortName)}${t.isCustom ? ' · 自建' : ''}
                      </div>
                      <div class="muted-note" style="font-size:11px">均 ${t.avgOvr} · 顶 ${t.maxOvr}</div>
                    </div>
                    ${picked ? ICONS.check : ''}
                  </button>
                `;
              })
              .join('')}
          </div>

          ${
            this.draftType === 'league' && previewDivs.length >= 2
              ? `
            <div>
              <div style="font-size:12px;font-weight:700;margin-bottom:6px;color:var(--md-on-surface-variant)">
                分组预览（可点 ↑ / ↓ 手动调整任意球队所在组别，每组至少 2 队）
              </div>
              <div class="div-preview-grid">
                ${previewDivs
                  .map(
                    (d, di) => `
                  <div class="div-preview-card">
                    <div style="font-size:12px;font-weight:700;margin-bottom:4px;color:var(--md-primary)">
                      ${esc(d.name)}（${d.teamIds.length} 队）
                    </div>
                    ${d.teamIds
                      .map((tid) => {
                        const t = this.getTeamSafe(tid);
                        return `
                        <div class="div-preview-team">
                          <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.shortName)} <em class="muted-note" style="font-style:normal">(${t.avgOvr})</em></span>
                          <span style="display:inline-flex;gap:3px;flex-shrink:0">
                            ${di > 0 ? `<button type="button" class="m3-chip-btn" style="padding:1px 5px;font-size:10px" data-move-team="${tid}" data-move-dir="-1" title="上调一级">↑</button>` : ''}
                            ${di < previewDivs.length - 1 ? `<button type="button" class="m3-chip-btn" style="padding:1px 5px;font-size:10px" data-move-team="${tid}" data-move-dir="1" title="下调一级">↓</button>` : ''}
                          </span>
                        </div>
                      `;
                      })
                      .join('')}
                  </div>
                `
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          ${this.draftError ? `<div class="status-banner err">${esc(this.draftError)}</div>` : ''}

          <div class="modal-actions">
            <button type="button" class="m3-btn m3-btn-outlined" id="btn-cancel-create">取消</button>
            <button type="button" class="m3-btn m3-btn-filled" id="btn-confirm-create" ${countValid ? '' : 'disabled'}>
              ${ICONS.check} 创建赛事
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private bindEvents(comp: CompetitionSave, activeFix: CompetitionFixture | null) {
    this.root.querySelector<HTMLButtonElement>('#btn-comp-back')!.onclick = () => this.onBackLobby();
    this.root.querySelector<HTMLButtonElement>('#btn-comp-builder')!.onclick = () => this.onOpenBuilder();

    const switchSel = this.root.querySelector<HTMLSelectElement>('#sel-comp-switch');
    if (switchSel) {
      switchSel.onchange = () => {
        this.activeCompId = switchSel.value;
        const next = this.getActiveComp();
        this.selectedRound = next.currentRound;
        this.selectedDivisionId = '';
        this.fixtureDivisionFilter = 'all';
        this.activeTab = 'main';
        this.render();
      };
    }

    const openCreate = () => {
      this.showCreateModal = true;
      this.draftError = '';
      this.draftCustomDivisions = null;
      this.render();
    };
    this.root.querySelector<HTMLButtonElement>('#btn-comp-new')!.onclick = openCreate;
    const heroNew = this.root.querySelector<HTMLButtonElement>('#btn-comp-new-hero');
    if (heroNew) heroNew.onclick = openCreate;

    const delBtn = this.root.querySelector<HTMLButtonElement>('#btn-comp-del');
    if (delBtn) {
      delBtn.onclick = () => {
        const nextList = deleteCompetition(comp.id);
        this.activeCompId = nextList[0].id;
        this.selectedRound = nextList[0].currentRound;
        this.selectedDivisionId = '';
        this.render();
      };
    }

    const nextSeasonBtn = this.root.querySelector<HTMLButtonElement>('#btn-comp-next-season');
    if (nextSeasonBtn) {
      nextSeasonBtn.onclick = () => {
        const nextComp = startNextSeason(comp);
        this.activeCompId = nextComp.id;
        this.selectedRound = 0;
        this.selectedDivisionId = '';
        this.fixtureDivisionFilter = 'all';
        this.activeTab = 'main';
        this.render();
      };
    }

    this.root.querySelectorAll<HTMLButtonElement>('[data-comp-tab]').forEach((btn) => {
      btn.onclick = () => {
        this.activeTab = btn.dataset.compTab as 'main' | 'fixtures' | 'leaders' | 'history';
        this.render();
      };
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-div]').forEach((btn) => {
      btn.onclick = () => {
        this.selectedDivisionId = btn.dataset.pickDiv!;
        this.render();
      };
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-fix-div]').forEach((btn) => {
      btn.onclick = () => {
        this.fixtureDivisionFilter = btn.dataset.fixDiv!;
        this.render();
      };
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pick-round]').forEach((btn) => {
      btn.onclick = () => {
        this.selectedRound = Number(btn.dataset.pickRound);
        this.render();
      };
    });

    const userFormSel = this.root.querySelector<HTMLSelectElement>('#sel-comp-user-form');
    if (userFormSel && activeFix) {
      userFormSel.onchange = () => {
        if (comp.userTeamId === activeFix.homeTeamId) this.userHomeFormId = userFormSel.value;
        else this.userAwayFormId = userFormSel.value;
      };
    }

    const simBtn = this.root.querySelector<HTMLButtonElement>('#btn-comp-sim-round');
    if (simBtn) {
      simBtn.onclick = () => {
        simulateCurrentRound(comp);
        this.selectedRound = Math.min(comp.currentRound, Math.max(0, comp.totalRounds - 1));
        this.render();
      };
    }

    const playBtn = this.root.querySelector<HTMLButtonElement>('#btn-comp-play-match');
    if (playBtn && activeFix) {
      playBtn.onclick = () => {
        const hTeam = this.getTeamSafe(activeFix.homeTeamId);
        const aTeam = this.getTeamSafe(activeFix.awayTeamId);
        const hDef = comp.mode === '11v11' ? hTeam.defaultFormation11 : hTeam.defaultFormation8;
        const aDef = comp.mode === '11v11' ? aTeam.defaultFormation11 : aTeam.defaultFormation8;
        this.onStartMatch({
          comp,
          fixture: activeFix,
          homeFormationId: getFormationById(this.userHomeFormId || hDef, comp.mode).id,
          awayFormationId: getFormationById(this.userAwayFormId || aDef, comp.mode).id,
        });
      };
    }

    // Create Modal Events
    if (this.showCreateModal) {
      const closeModal = () => {
        this.showCreateModal = false;
        this.render();
      };
      this.root.querySelector<HTMLButtonElement>('#btn-close-create')!.onclick = closeModal;
      this.root.querySelector<HTMLButtonElement>('#btn-cancel-create')!.onclick = closeModal;
      const bd = this.root.querySelector<HTMLElement>('#comp-create-backdrop');
      if (bd) {
        bd.onclick = (e) => {
          if (e.target === bd) closeModal();
        };
      }

      this.root.querySelectorAll<HTMLButtonElement>('[data-draft-type]').forEach((btn) => {
        btn.onclick = () => {
          const nextType = btn.dataset.draftType as CompetitionType;
          this.draftType = nextType;
          this.draftCustomDivisions = null;
          if (nextType === 'cup') {
            if (this.draftName === '校园升降级联赛') this.draftName = '野球八强杯';
            if (![4, 8, 16, 32].includes(this.draftTeamIds.length)) {
              this.draftTeamIds = getAllTeams().slice(0, 8).map((t) => t.id);
            }
          } else {
            if (this.draftName === '野球八强杯') this.draftName = '校园升降级联赛';
          }
          this.render();
        };
      });

      this.root.querySelector<HTMLButtonElement>('#btn-draft-tiered')!.onclick = () => {
        const tiered = createPresetTieredLeague(
          this.draftUserTeamId || 'computer-sci',
          this.draftMode
        );
        upsertCompetition(tiered);
        this.activeCompId = PRESET_TIERED_LEAGUE_ID;
        this.selectedRound = 0;
        this.selectedDivisionId = '';
        this.showCreateModal = false;
        this.activeTab = 'main';
        this.render();
      };

      this.root.querySelector<HTMLInputElement>('#inp-draft-name')!.oninput = (e) => {
        this.draftName = (e.currentTarget as HTMLInputElement).value;
      };
      this.root.querySelector<HTMLSelectElement>('#sel-draft-user-team')!.onchange = (e) => {
        this.draftUserTeamId = (e.currentTarget as HTMLSelectElement).value;
      };
      this.root.querySelector<HTMLSelectElement>('#sel-draft-mode')!.onchange = (e) => {
        this.draftMode = (e.currentTarget as HTMLSelectElement).value as PitchMode;
      };
      this.root.querySelector<HTMLSelectElement>('#sel-draft-dur')!.onchange = (e) => {
        this.draftHalfSec = Number((e.currentTarget as HTMLSelectElement).value);
      };
      this.root.querySelector<HTMLSelectElement>('#sel-draft-diff')!.onchange = (e) => {
        this.draftDifficulty = (e.currentTarget as HTMLSelectElement).value as Difficulty;
      };

      const divSel = this.root.querySelector<HTMLSelectElement>('#sel-draft-divs');
      if (divSel) {
        divSel.onchange = () => {
          this.draftDivisionCount = Number(divSel.value);
          this.draftCustomDivisions = null;
          this.render();
        };
      }
      const promoSel = this.root.querySelector<HTMLSelectElement>('#sel-draft-promo');
      if (promoSel) {
        promoSel.onchange = () => {
          this.draftPromoteCount = Number(promoSel.value);
        };
      }
      const seedSel = this.root.querySelector<HTMLSelectElement>('#sel-draft-seed');
      if (seedSel) {
        seedSel.onchange = () => {
          this.draftSeedByRating = seedSel.value === 'rating';
          this.draftCustomDivisions = null;
          this.render();
        };
      }
      const dbl = this.root.querySelector<HTMLInputElement>('#chk-draft-double');
      if (dbl) {
        dbl.onchange = () => {
          this.draftDoubleRound = dbl.checked;
        };
      }

      this.root.querySelector<HTMLButtonElement>('#btn-pick-all')!.onclick = () => {
        this.draftTeamIds = getAllTeams().map((t) => t.id);
        this.draftCustomDivisions = null;
        this.render();
      };
      this.root.querySelector<HTMLButtonElement>('#btn-pick-preset10')!.onclick = () => {
        this.draftTeamIds = TEAMS.map((t) => t.id);
        this.draftCustomDivisions = null;
        this.render();
      };
      this.root.querySelector<HTMLButtonElement>('#btn-pick-cup8')!.onclick = () => {
        const all = getAllTeams().map((t) => t.id);
        for (let i = all.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [all[i], all[j]] = [all[j], all[i]];
        }
        this.draftTeamIds = all.slice(0, Math.min(8, all.length));
        this.draftCustomDivisions = null;
        this.render();
      };
      this.root.querySelector<HTMLButtonElement>('#btn-pick-custom')!.onclick = () => {
        const customs = getAllTeams()
          .filter((t) => t.isCustom)
          .map((t) => t.id);
        // No 16-team cap! Include all custom teams freely
        this.draftTeamIds = Array.from(new Set([...this.draftTeamIds, ...customs]));
        this.draftCustomDivisions = null;
        this.render();
      };
      this.root.querySelector<HTMLButtonElement>('#btn-pick-clear')!.onclick = () => {
        this.draftTeamIds = [];
        this.draftCustomDivisions = null;
        this.render();
      };

      this.root.querySelectorAll<HTMLButtonElement>('[data-toggle-team]').forEach((btn) => {
        btn.onclick = () => {
          const id = btn.dataset.toggleTeam!;
          if (this.draftTeamIds.includes(id)) {
            this.draftTeamIds = this.draftTeamIds.filter((x) => x !== id);
          } else {
            // Unlimited teams in league mode (no 16-team cap!)
            this.draftTeamIds = [...this.draftTeamIds, id];
          }
          this.draftCustomDivisions = null;
          this.render();
        };
      });

      this.root.querySelectorAll<HTMLButtonElement>('[data-move-team]').forEach((btn) => {
        btn.onclick = () => {
          const tid = btn.dataset.moveTeam!;
          const delta = Number(btn.dataset.moveDir);
          const divs = this.getDraftDivisions().map((d) => ({ ...d, teamIds: [...d.teamIds] }));
          const fromIdx = divs.findIndex((d) => d.teamIds.includes(tid));
          const toIdx = fromIdx + delta;
          if (fromIdx < 0 || toIdx < 0 || toIdx >= divs.length) return;
          if (divs[fromIdx].teamIds.length <= 2) {
            this.draftError = '每个联赛组至少需要保留 2 支球队。';
            this.render();
            return;
          }
          divs[fromIdx].teamIds = divs[fromIdx].teamIds.filter((x) => x !== tid);
          divs[toIdx].teamIds.push(tid);
          this.draftCustomDivisions = divs;
          this.draftError = '';
          this.render();
        };
      });

      this.root.querySelector<HTMLButtonElement>('#btn-confirm-create')!.onclick = () => {
        const count = this.draftTeamIds.length;
        if (this.draftType === 'league' && count < 4) {
          this.draftError = '联赛至少需要选择 4 支球队。';
          this.render();
          return;
        }
        if (this.draftType === 'cup' && ![4, 8, 16, 32].includes(count)) {
          this.draftError = '杯赛淘汰赛需选择 4、8、16 或 32 支球队。';
          this.render();
          return;
        }
        const divs = this.draftType === 'league' ? this.getDraftDivisions() : undefined;
        if (divs && divs.some((d) => d.teamIds.length < 2)) {
          this.draftError = '每个联赛组至少需要 2 支球队，请减少分组数或调整分配。';
          this.render();
          return;
        }
        const created = createCompetition({
          name: this.draftName,
          type: this.draftType,
          mode: this.draftMode,
          doubleRound: this.draftDoubleRound,
          difficulty: this.draftDifficulty,
          halfDurationSec: this.draftHalfSec,
          teamIds: this.draftTeamIds,
          divisionCount: this.draftDivisionCount,
          divisions: divs,
          promoteCount: this.draftPromoteCount,
          seedByRating: this.draftSeedByRating,
          userTeamId: this.draftUserTeamId || null,
        });
        upsertCompetition(created);
        this.activeCompId = created.id;
        this.selectedRound = 0;
        this.selectedDivisionId = '';
        this.fixtureDivisionFilter = 'all';
        this.activeTab = 'main';
        this.showCreateModal = false;
        this.render();
      };
    }
  }
}
