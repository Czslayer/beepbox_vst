// Copyright (c) John Nesky and contributing authors, distributed under the MIT license, see accompanying the LICENSE.md file.

import {Config} from "../synth/SynthConfig.js";
import {HTML} from "imperative-html/dist/esm/elements-strict.js";
import {SongDocument} from "./SongDocument.js";
import {Prompt} from "./Prompt.js";
import {ChangeGroup} from "./Change.js";
import {ChangeBeatsPerBar, ChangeTempo, ChangeTempoForBar, ChangeResetBarTempos} from "./changes.js";
import {ColorConfig} from "./ColorConfig.js";

const {button, div, span, h2, input, select, option, label} = HTML;

export class BeatsPerBarPrompt implements Prompt {
	private readonly _startBarInput: HTMLInputElement;
	private readonly _endBarInput: HTMLInputElement;
	private readonly _scopeSelect: HTMLSelectElement;
	private readonly _beatsInput: HTMLInputElement;
	private readonly _changeTempoCheckbox: HTMLInputElement;
	private readonly _tempoInput: HTMLInputElement;
	private readonly _conversionStrategySelect: HTMLSelectElement;
	private readonly _activeChangesList: HTMLDivElement;
	private readonly _previewDiv: HTMLDivElement;
	private readonly _cancelButton: HTMLButtonElement;
	private readonly _okayButton: HTMLButtonElement;
	private readonly _resetAllButton: HTMLButtonElement;
	private readonly _customRangeRow: HTMLDivElement;
	public readonly container: HTMLDivElement;

	private createPresetBtn(label: string, val: number): HTMLButtonElement {
		const btn = button({
			type: "button",
			style: `
				background: rgba(255, 255, 255, 0.08);
				border: 1px solid rgba(255, 255, 255, 0.2);
				border-radius: 4px;
				color: ${ColorConfig.primaryText};
				font-size: 11px;
				font-weight: bold;
				padding: 3px 7px;
				margin: 2px;
				cursor: pointer;
			`
		}, label);
		btn.addEventListener("click", () => {
			this._beatsInput.value = val + "/4";
			this._updatePreviewText();
			this._beatsInput.focus();
		});
		return btn;
	}

	constructor(private _doc: SongDocument) {
		const currentBarNum = this._doc.bar + 1;
		const currentBarBeats = this._doc.song.getBeatsPerBar(this._doc.bar);
		const currentBarTempo = this._doc.song.getTempoForBar(this._doc.bar);
		const hasTempoOverrideAtBar = this._doc.song.barTempos != null && (this._doc.song.barTempos[this._doc.bar] | 0) > 0;

		this._startBarInput = input({
			type: "number",
			min: "1",
			max: this._doc.song.barCount.toString(),
			value: currentBarNum.toString(),
			style: "width: 50px; padding: 3px; font-size: 12px; background: rgba(0,0,0,0.3); color: #fff; border: 1px solid rgba(255,255,255,0.2); border-radius: 4px; text-align: center;"
		});

		this._endBarInput = input({
			type: "number",
			min: "1",
			max: this._doc.song.barCount.toString(),
			value: this._doc.song.barCount.toString(),
			style: "width: 50px; padding: 3px; font-size: 12px; background: rgba(0,0,0,0.3); color: #fff; border: 1px solid rgba(255,255,255,0.2); border-radius: 4px; text-align: center;"
		});

		this._scopeSelect = select({style: "flex-grow: 1; padding: 3px; font-size: 11px; background: rgba(0,0,0,0.3); color: #fff; border: 1px solid rgba(255,255,255,0.2); border-radius: 4px;"},
			option({value: "fromBarToEnd"}, `From Bar ${currentBarNum} onwards`),
			option({value: "onlyThisBar"}, `Only Bar ${currentBarNum}`),
			option({value: "customRange"}, "Custom Range (Bar X to Y)"),
			option({value: "entireSong"}, "Entire Song (All Bars)")
		);

		this._customRangeRow = div({style: "display: none; align-items: center; gap: 6px; margin-top: 4px; font-size: 11px;"},
			span("Through Bar:"),
			this._endBarInput
		);

		this._beatsInput = input({
			type: "text",
			value: currentBarBeats + "/4",
			style: "width: 70px; padding: 3px 6px; font-family: monospace; font-size: 13px; font-weight: bold; background: rgba(0,0,0,0.3); color: #ffea75; border: 1px solid #ffb400; border-radius: 4px; text-align: center;"
		});

		this._changeTempoCheckbox = input({
			type: "checkbox",
			checked: hasTempoOverrideAtBar,
			style: "margin: 0 6px 0 0; cursor: pointer;"
		});

		this._tempoInput = input({
			type: "number",
			min: Config.tempoMin.toString(),
			max: Config.tempoMax.toString(),
			step: "1",
			value: currentBarTempo.toString(),
			style: "width: 70px; padding: 3px 6px; font-family: monospace; font-size: 13px; font-weight: bold; background: rgba(0,0,0,0.3); color: #9effa8; border: 1px solid #44bb66; border-radius: 4px; text-align: center;"
		});

		this._conversionStrategySelect = select({style: "width: 100%; font-size: 11px;"},
			option({value: "splice"}, "Splice beats at end of bars."),
			option({value: "stretch"}, "Stretch notes to fit in bars."),
			option({value: "overflow"}, "Overflow notes across bars.")
		);

		this._activeChangesList = div({
			style: "margin-top: 4px; max-height: 90px; overflow-y: auto; padding: 4px 6px; background: rgba(0, 0, 0, 0.25); border-radius: 4px; font-size: 11px; color: #bbbbdd;"
		});

		this._previewDiv = div({
			style: "margin-top: 6px; padding: 6px 8px; background: rgba(0, 0, 0, 0.4); border: 1px solid rgba(136, 187, 255, 0.3); border-radius: 4px; font-size: 11px; color: #c0dbff; text-align: left; line-height: 1.4; word-break: break-word;"
		});

		this._cancelButton = button({class: "cancelButton"}, "Cancel");
		this._okayButton = button({class: "okayButton", style: "width: 45%;"}, "Apply");
		this._resetAllButton = button({
			type: "button",
			style: "padding: 2px 6px; font-size: 10px; background: rgba(180, 50, 50, 0.4); border: 1px solid #dd6666; border-radius: 3px; color: #ffaaaa; cursor: pointer;"
		}, "Reset All Changes");

		const presetRow = div({style: "display: flex; flex-wrap: wrap; justify-content: center; margin: 4px 0;"},
			this.createPresetBtn("2/4", 2),
			this.createPresetBtn("3/4", 3),
			this.createPresetBtn("4/4", 4),
			this.createPresetBtn("5/4", 5),
			this.createPresetBtn("6/4", 6),
			this.createPresetBtn("7/4", 7),
			this.createPresetBtn("8/4", 8),
		);

		this.container = div({class: "prompt noSelection", style: "width: 360px; text-align: left;"},
			h2({style: "text-align: center; margin-bottom: 8px; color: #88bbff;"}, "⏱️ Time Signature & Tempo"),

			div({style: "background: rgba(0,0,0,0.2); padding: 8px; border-radius: 4px; margin-bottom: 8px;"},
				div({style: "display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;"},
					span({style: "font-size: 11px; font-weight: bold;"}, "Change at Bar:"),
					this._startBarInput,
					this._scopeSelect
				),
				this._customRangeRow,
				div({style: "display: flex; align-items: center; justify-content: space-between; margin-top: 8px;"},
					span({style: "font-size: 11px; font-weight: bold;"}, "New Time Signature:"),
					this._beatsInput
				),
				presetRow,
				div({style: "display: flex; align-items: center; justify-content: space-between; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.1);"},
					label({style: "display: flex; align-items: center; font-size: 11px; font-weight: bold; cursor: pointer;", title: "Also change BPM tempo starting at this section"},
						this._changeTempoCheckbox,
						span("Set Tempo (BPM):")
					),
					this._tempoInput
				)
			),

			div({style: "display: flex; align-items: center; justify-content: space-between; margin-top: 4px;"},
				span({style: "font-size: 10px; font-weight: bold; color: #aaaabb;"}, "Active Time Sig / Tempo Changes:"),
				this._resetAllButton
			),
			this._activeChangesList,

			div({style: "margin-top: 6px; font-size: 10px; font-weight: bold; color: #aaaabb;"}, "Song Time Signature & Tempo Flow:"),
			this._previewDiv,

			div({style: "display: flex; flex-direction: row; align-items: center; height: 2em; justify-content: flex-end; margin-top: 8px;"},
				div({class: "selectContainer", style: "width: 100%;"}, this._conversionStrategySelect)
			),

			div({style: "display: flex; flex-direction: row-reverse; justify-content: space-between; margin-top: 10px;"},
				this._okayButton,
				this._cancelButton
			)
		);

		const lastStrategy: string | null = window.localStorage.getItem("beatCountStrategy");
		if (lastStrategy != null) {
			this._conversionStrategySelect.value = lastStrategy;
		}

		this._renderActiveChanges();
		this._updatePreviewText();

		this._scopeSelect.addEventListener("change", this._onScopeChanged);
		this._startBarInput.addEventListener("input", this._onStartBarInputChanged);
		this._endBarInput.addEventListener("input", this._updatePreviewText);
		this._beatsInput.addEventListener("input", this._updatePreviewText);
		this._changeTempoCheckbox.addEventListener("change", this._updatePreviewText);
		this._tempoInput.addEventListener("input", this._onTempoInputChanged);
		this._resetAllButton.addEventListener("click", this._onResetAll);

		this._okayButton.addEventListener("click", this._saveChanges);
		this._cancelButton.addEventListener("click", this._close);
		this.container.addEventListener("keydown", this._whenKeyPressed);

		this._beatsInput.select();
		setTimeout(() => this._beatsInput.focus());
	}

	private _onScopeChanged = (): void => {
		const isCustom = this._scopeSelect.value === "customRange";
		this._customRangeRow.style.display = isCustom ? "flex" : "none";
		this._updatePreviewText();
	};

	private _onStartBarInputChanged = (): void => {
		const barNum = parseInt(this._startBarInput.value) || 1;
		const optFrom = this._scopeSelect.children[0] as HTMLOptionElement;
		const optOnly = this._scopeSelect.children[1] as HTMLOptionElement;
		if (optFrom) optFrom.textContent = `From Bar ${barNum} onwards`;
		if (optOnly) optOnly.textContent = `Only Bar ${barNum}`;
		this._updatePreviewText();
	};

	private _onTempoInputChanged = (): void => {
		this._changeTempoCheckbox.checked = true;
		this._updatePreviewText();
	};

	private _renderActiveChanges(): void {
		while (this._activeChangesList.firstChild) {
			this._activeChangesList.removeChild(this._activeChangesList.firstChild);
		}

		const barCount = this._doc.song.barCount;
		const changePoints: {bar: number, beats: number, tempo: number}[] = [];
		let prevBeats = -1;
		let prevTempo = -1;
		for (let b = 0; b < barCount; b++) {
			const beats = this._doc.song.getBeatsPerBar(b);
			const tempo = this._doc.song.getTempoForBar(b);
			if (b === 0 || beats !== prevBeats || tempo !== prevTempo) {
				changePoints.push({bar: b, beats, tempo});
				prevBeats = beats;
				prevTempo = tempo;
			}
		}

		for (let i = 0; i < changePoints.length; i++) {
			const cp = changePoints[i];
			const isFirst = (i === 0);
			const row = div({style: "display: flex; justify-content: space-between; align-items: center; margin: 2px 0; padding: 2px 4px; background: rgba(255,255,255,0.03); border-radius: 3px;"},
				span({style: "font-weight: bold; color: " + (isFirst ? "#c0dbff" : "#ffea75") + ";"},
					`${isFirst ? "🏁" : "⚡"} Bar ${cp.bar + 1}: ${cp.beats}/4 • ${cp.tempo} BPM ${isFirst ? "(Start)" : ""}`
				)
			);

			if (!isFirst) {
				const removeBtn = button({
					type: "button",
					title: `Remove time signature & tempo change at Bar ${cp.bar + 1}`,
					style: "background: none; border: 1px solid rgba(255, 100, 100, 0.4); border-radius: 2px; color: #ff8888; font-size: 10px; cursor: pointer; padding: 1px 4px;"
				}, "× Remove");

				removeBtn.addEventListener("click", () => {
					this._removeChangePoint(cp.bar);
				});
				row.appendChild(removeBtn);
			}

			this._activeChangesList.appendChild(row);
		}
	}

	private _removeChangePoint(targetBar: number): void {
		const group = new ChangeGroup();
		const targetBeatsVal = this._doc.song.getBeatsPerBar(targetBar);
		const targetTempoVal = this._doc.song.getTempoForBar(targetBar);
		const precedingBeats = this._doc.song.getBeatsPerBar(Math.max(0, targetBar - 1));
		const precedingTempo = this._doc.song.getTempoForBar(Math.max(0, targetBar - 1));

		let runEnd = targetBar;
		while (
			runEnd + 1 < this._doc.song.barCount &&
			this._doc.song.getBeatsPerBar(runEnd + 1) === targetBeatsVal &&
			this._doc.song.getTempoForBar(runEnd + 1) === targetTempoVal
		) {
			runEnd++;
		}

		const targetBarBeats: number[] = [];
		for (let b = 0; b < this._doc.song.barCount; b++) {
			targetBarBeats[b] = (b >= targetBar && b <= runEnd) ? precedingBeats : this._doc.song.getBeatsPerBar(b);
		}
		group.append(new ChangeBeatsPerBar(this._doc, this._doc.song.beatsPerBar, this._conversionStrategySelect.value, targetBarBeats));

		if (this._doc.song.barTempos != null && this._doc.song.barTempos.length > 0 && targetTempoVal !== precedingTempo) {
			const simulatedTempos: number[] = [];
			for (let b = 0; b < this._doc.song.barCount; b++) {
				simulatedTempos[b] = (b >= targetBar && b <= runEnd) ? precedingTempo : this._doc.song.getTempoForBar(b);
			}
			const firstTempo = simulatedTempos[0];
			const allSameTempo = simulatedTempos.every(t => t === firstTempo);
			if (allSameTempo) {
				group.append(new ChangeTempo(this._doc, this._doc.song.tempo, firstTempo));
				group.append(new ChangeResetBarTempos(this._doc));
			} else {
				group.append(new ChangeTempoForBar(this._doc, targetBar, runEnd, precedingTempo));
			}
		}

		this._doc.record(group, true);
		this._renderActiveChanges();
		this._updatePreviewText();
	}

	private _onResetAll = (): void => {
		const group = new ChangeGroup();
		group.append(new ChangeBeatsPerBar(this._doc, this._doc.song.beatsPerBar, this._conversionStrategySelect.value, []));
		group.append(new ChangeResetBarTempos(this._doc));
		this._doc.record(group, true);
		this._changeTempoCheckbox.checked = false;
		this._tempoInput.value = this._doc.song.tempo.toString();
		this._renderActiveChanges();
		this._updatePreviewText();
	};

	private _parseBeatsInput(): number {
		const raw = this._beatsInput.value.trim().replace(/\/[0-9]+/g, "");
		const val = parseInt(raw, 10);
		if (isNaN(val)) return 4;
		return Math.max(Config.beatsPerBarMin, Math.min(Config.beatsPerBarMax, val));
	}

	private _parseTempoInput(): number {
		const val = parseInt(this._tempoInput.value, 10);
		if (isNaN(val)) return this._doc.song.getTempoForBar(this._doc.bar);
		return Math.max(Config.tempoMin, Math.min(Config.tempoMax, Math.round(val)));
	}

	private _updatePreviewText = (): void => {
		const newBeats = this._parseBeatsInput();
		const applyTempo = this._changeTempoCheckbox.checked;
		const newTempo = this._parseTempoInput();
		const sBar = Math.max(0, Math.min(this._doc.song.barCount - 1, (parseInt(this._startBarInput.value) || 1) - 1));
		const scope = this._scopeSelect.value;
		let eBar = sBar;

		if (scope === "fromBarToEnd") {
			eBar = this._doc.song.barCount - 1;
		} else if (scope === "entireSong") {
			eBar = this._doc.song.barCount - 1;
		} else if (scope === "customRange") {
			eBar = Math.max(sBar, Math.min(this._doc.song.barCount - 1, (parseInt(this._endBarInput.value) || this._doc.song.barCount) - 1));
		}

		// Build preview segments
		const simulatedBeats: number[] = [];
		const simulatedTempos: number[] = [];
		for (let b = 0; b < this._doc.song.barCount; b++) {
			if (scope === "entireSong" || (b >= sBar && b <= eBar)) {
				simulatedBeats[b] = newBeats;
				simulatedTempos[b] = applyTempo ? newTempo : this._doc.song.getTempoForBar(b);
			} else {
				simulatedBeats[b] = this._doc.song.getBeatsPerBar(b);
				simulatedTempos[b] = this._doc.song.getTempoForBar(b);
			}
		}

		const segments: string[] = [];
		let segStart = 0;
		let curBeats = simulatedBeats[0];
		let curTempo = simulatedTempos[0];
		for (let b = 1; b <= this._doc.song.barCount; b++) {
			if (b === this._doc.song.barCount || simulatedBeats[b] !== curBeats || simulatedTempos[b] !== curTempo) {
				const segLength = b - segStart;
				if (segLength === 1) {
					segments.push(`Bar ${segStart + 1}: ${curBeats}/4 (${curTempo} BPM)`);
				} else {
					segments.push(`Bars ${segStart + 1}-${b}: ${curBeats}/4 (${curTempo} BPM)`);
				}
				if (b < this._doc.song.barCount) {
					segStart = b;
					curBeats = simulatedBeats[b];
					curTempo = simulatedTempos[b];
				}
			}
		}

		this._previewDiv.textContent = segments.join("  ➔  ");
	};

	private _close = (): void => {
		this._doc.undo();
	};

	public cleanUp = (): void => {
		this._scopeSelect.removeEventListener("change", this._onScopeChanged);
		this._startBarInput.removeEventListener("input", this._onStartBarInputChanged);
		this._endBarInput.removeEventListener("input", this._updatePreviewText);
		this._beatsInput.removeEventListener("input", this._updatePreviewText);
		this._changeTempoCheckbox.removeEventListener("change", this._updatePreviewText);
		this._tempoInput.removeEventListener("input", this._onTempoInputChanged);
		this._resetAllButton.removeEventListener("click", this._onResetAll);
		this._okayButton.removeEventListener("click", this._saveChanges);
		this._cancelButton.removeEventListener("click", this._close);
		this.container.removeEventListener("keydown", this._whenKeyPressed);
	};

	private _whenKeyPressed = (event: KeyboardEvent): void => {
		if ((<Element>event.target).tagName !== "BUTTON" && event.keyCode === 13) { // Enter key
			this._saveChanges();
		}
	};

	private _saveChanges = (): void => {
		window.localStorage.setItem("beatCountStrategy", this._conversionStrategySelect.value);
		this._doc.prompt = null;

		const newBeats = this._parseBeatsInput();
		const sBar = Math.max(0, Math.min(this._doc.song.barCount - 1, (parseInt(this._startBarInput.value) || 1) - 1));
		const scope = this._scopeSelect.value;

		let startBar = sBar;
		let endBar = sBar;

		if (scope === "fromBarToEnd") {
			startBar = sBar;
			endBar = this._doc.song.barCount - 1;
		} else if (scope === "entireSong") {
			startBar = 0;
			endBar = this._doc.song.barCount - 1;
		} else if (scope === "customRange") {
			startBar = sBar;
			endBar = Math.max(sBar, Math.min(this._doc.song.barCount - 1, (parseInt(this._endBarInput.value) || this._doc.song.barCount) - 1));
		}

		const group = new ChangeGroup();
		group.append(new ChangeBeatsPerBar(this._doc, newBeats, this._conversionStrategySelect.value, undefined, startBar, endBar));

		if (this._changeTempoCheckbox.checked) {
			const newTempo = this._parseTempoInput();
			if (scope === "entireSong" || (startBar === 0 && endBar >= this._doc.song.barCount - 1)) {
				group.append(new ChangeTempo(this._doc, this._doc.song.tempo, newTempo));
				group.append(new ChangeResetBarTempos(this._doc));
			} else {
				let allUniformAfter = true;
				for (let b = 0; b < this._doc.song.barCount; b++) {
					const t = (b >= startBar && b <= endBar) ? newTempo : this._doc.song.getTempoForBar(b);
					if (t !== newTempo) {
						allUniformAfter = false;
						break;
					}
				}
				if (allUniformAfter) {
					group.append(new ChangeTempo(this._doc, this._doc.song.tempo, newTempo));
					group.append(new ChangeResetBarTempos(this._doc));
				} else {
					group.append(new ChangeTempoForBar(this._doc, startBar, endBar, newTempo));
				}
			}
		}

		this._doc.record(group, true);
	};
}
