// Copyright (c) John Nesky and contributing authors, distributed under the MIT license, see accompanying the LICENSE.md file.

import {Chord, Transition, Config} from "../synth/SynthConfig.js";
import {prettyNumber} from "./EditorConfig.js";
import {ColorConfig} from "./ColorConfig.js";
import {NotePin, Note, makeNotePin, Pattern, Instrument} from "../synth/synth.js";
import {SongDocument} from "./SongDocument.js";
import {HTML, SVG} from "imperative-html/dist/esm/elements-strict.js";
import {EasyPointers, Point2d} from "./EasyPointers.js";
import {ChangeSequence, UndoableChange} from "./Change.js";
import {ChangeChannelBar, ChangeDragSelectedNotes, ChangeEnsurePatternExists, ChangeNoteTruncate, ChangeNoteAdded, ChangePatternSelection, ChangePinTime, ChangeSizeBend, ChangePitchBend, ChangePitchAdded, ChangeTogglePedalMarker} from "./changes.js";

function makeEmptyReplacementElement<T extends Node>(node: T): T {
	const clone: T = <T> node.cloneNode(false);
	node.parentNode!.replaceChild(clone, node);
	return clone;
}

class PatternCursor {
	public valid:        boolean = false;
	public overrideScrolling: boolean = false; // If true, then a vertical drag on a touchscreen from this point should manipulate the note's volume instead of scrolling the page.
	public prevNote:     Note | null = null;
	public curNote:      Note | null = null;
	public nextNote:     Note | null = null;
	public pitch:        number = 0;
	public pitchIndex:   number = -1;
	public abovePitchIndex: number = 0;
	public curIndex:     number = 0;
	public start:        number = 0;
	public end:          number = 0;
	public part:         number = 0;
	public exactPart:    number = 0;
	public nearPinIndex: number = 0;
	public pins:         NotePin[] = [];
}

export class PatternEditor {
	private readonly _svgNoteBackground: SVGPatternElement = SVG.pattern({x: "0", y: "0", patternUnits: "userSpaceOnUse"});
	private readonly _svgDrumBackground: SVGPatternElement = SVG.pattern({x: "0", y: "0", patternUnits: "userSpaceOnUse"});
	private readonly _svgBackground: SVGRectElement = SVG.rect({x: "0", y: "0", "pointer-events": "none"});
	private _svgNoteContainer: SVGSVGElement = SVG.svg();
	private readonly _svgPlayhead: SVGRectElement = SVG.rect({x: "0", y: "0", width: "4", fill: ColorConfig.playhead, "pointer-events": "none"});
	private readonly _selectionRect: SVGRectElement = SVG.rect({fill: ColorConfig.boxSelectionFill, stroke: ColorConfig.hoverPreview, "stroke-width": 2, "stroke-dasharray": "5, 3", "pointer-events": "none", display: "none"});
	private readonly _svgPreview: SVGPathElement = SVG.path({fill: "none", stroke: ColorConfig.hoverPreview, "stroke-width": "2", "pointer-events": "none"});
	private readonly _svg: SVGSVGElement = SVG.svg({style: `background-color: ${ColorConfig.editorBackground}; touch-action: pan-y; position: absolute;`, width: "100%", height: "100%"},
		SVG.defs(
			this._svgNoteBackground,
			this._svgDrumBackground,
		),
		this._svgBackground,
		this._selectionRect,
		this._svgNoteContainer,
		this._svgPreview,
		this._svgPlayhead,
	);
	public readonly container: HTMLDivElement = HTML.div({style: "height: 100%; overflow:hidden; position: relative; flex-grow: 1; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none;"}, this._svg);
	
	private readonly _pointers: EasyPointers = new EasyPointers(this._svg, {holdStillMinMillis: 800});
	
	private readonly _backgroundPitchRows: SVGRectElement[] = [];
	private readonly _backgroundDrumRow: SVGRectElement = SVG.rect();
	
	private _editorWidth: number;
	private _editorHeight: number;
	private _partWidth: number;
	private _pitchHeight: number = -1;
	private _pitchCount: number;
	private _mouseX: number = 0;
	private _mouseY: number = 0;
	private _mouseDragging: boolean = false;
	private _mouseHorizontal: boolean = false;
	private _copiedPinChannels: NotePin[][] = [];
	private _copiedPins: NotePin[];
	private _mouseXStart: number = 0;
	private _mouseYStart: number = 0;
	private _ctrlHeld: boolean = false;
	private _shiftHeld: boolean = false;
	private _oHeld: boolean = false;
	private _draggingStartOfSelection: boolean = false;
	private _draggingEndOfSelection: boolean = false;
	private _draggingSelectionContents: boolean = false;
	private _dragTime: number = 0;
	private _dragPitch: number = 0;
	private _dragSize: number = 0;
	private _dragVisible: boolean = false;
	private _dragChange: UndoableChange | null = null;
	private _pHeld: boolean = false;
	private _changePatternSelection: UndoableChange | null = null;
	private _lastChangeWasPatternSelection: boolean = false;
	private _cursor: PatternCursor = new PatternCursor();
	private _pattern: Pattern | null = null;
	private _playheadX: number = 0.0;
	private _octaveOffset: number = 0;
	private _renderedWidth: number = -1;
	private _renderedHeight: number = -1;
	private _renderedBeatWidth: number = -1;
	private _renderedPitchHeight: number = -1;
	private _renderedFifths: boolean = false;
	private _renderedDrums: boolean = false;
	private _renderedRhythm: number = -1;
	private _renderedPitchChannelCount: number = -1;
	private _renderedNoiseChannelCount: number = -1;
	private _followPlayheadBar: number = -1;
	
	constructor(private _doc: SongDocument, private _interactive: boolean, private _barOffset: number) {
		this._svgNoteBackground.setAttribute("id", "patternEditorNoteBackground" + this._barOffset);
		this._svgDrumBackground.setAttribute("id", "patternEditorDrumBackground" + this._barOffset);
		this._svgBackground.setAttribute("fill", "url(#patternEditorNoteBackground" + this._barOffset + ")");

		for (let i: number = 0; i < Config.pitchesPerOctave; i++) {
			const rectangle: SVGRectElement = SVG.rect();
			rectangle.setAttribute("x", "1");
			rectangle.setAttribute("fill", (i == 0) ? ColorConfig.tonic : ColorConfig.pitchBackground);
			this._svgNoteBackground.appendChild(rectangle);
			this._backgroundPitchRows[i] = rectangle;
		}

		this._backgroundDrumRow.setAttribute("x", "1");
		this._backgroundDrumRow.setAttribute("y", "1");
		this._backgroundDrumRow.setAttribute("fill", ColorConfig.pitchBackground);
		this._svgDrumBackground.appendChild(this._backgroundDrumRow);
		
		if (this._interactive) {
			this._updateCursorStatus();
			this._updatePreview();
			window.requestAnimationFrame(this._animatePlayhead);
			this._svg.addEventListener("pointerenter", this._onPointerMove);
			this._svg.addEventListener("pointerleave", this._onPointerLeave);
			this._svg.addEventListener("pointerdown", this._onPointerDown);
			this._svg.addEventListener("pointermove", this._onPointerMove);
			this._svg.addEventListener("pointerup", this._onPointerUp);
			this._svg.addEventListener("pointercancel", this._onPointerCancel);
			window.addEventListener("keydown", (event: KeyboardEvent) => {
				if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
				if (event.key == "o" || event.key == "O" || event.code == "KeyO") {
					this._oHeld = true;
				}
				if (event.key == "p" || event.key == "P" || event.code == "KeyP") {
					this._pHeld = true;
					this._updatePreview();
				}
			});
			window.addEventListener("keyup", (event: KeyboardEvent) => {
				if (event.key == "o" || event.key == "O" || event.code == "KeyO") {
					this._oHeld = false;
				}
				if (event.key == "p" || event.key == "P" || event.code == "KeyP") {
					this._pHeld = false;
					this._updatePreview();
				}
			});
			window.addEventListener("blur", () => {
				this._oHeld = false;
				this._pHeld = false;
			});
		} else {
			this._svgPlayhead.style.display = "none";
			this._svg.appendChild(SVG.rect({x: 0, y: 0, width: 10000, height: 10000, fill: ColorConfig.editorBackground, style: "opacity: 0.5;"}));
		}
		
		this.resetCopiedPins();
	}
	
	private _getBeatsPerBar(): number {
		return this._doc.song.getBeatsPerBar(this._doc.bar + this._barOffset);
	}
	
	public getHoveredStep32AndPitch(): {step32: number, pitch: number} | null {
		if (this._mouseX < 0 || this._mouseX > this._editorWidth || this._mouseY < 0 || this._mouseY > this._editorHeight || this._pitchHeight <= 0) return null;
		const partsPer32nd: number = 3;
		const step32: number = Math.max(0, Math.min(this._getBeatsPerBar() * 8 - 1, Math.floor(this._mouseX / (this._partWidth * partsPer32nd))));
		const mousePitch: number = this._findMousePitch(this._mouseY);
		const snappedPitch: number = this._snapToPitch(mousePitch, 0, this._getMaxPitch());
		return {step32, pitch: snappedPitch};
	}
	
	private _getMaxPitch(): number {
		return this._doc.song.getChannelIsNoise(this._doc.channel) ? Config.drumCount - 1 : Config.maxPitch;
	}
	
	private _getMaxDivision(): number {
		const rhythmStepsPerBeat: number = Config.rhythms[this._doc.song.rhythm].stepsPerBeat;
		if (rhythmStepsPerBeat % 4 == 0) {
			// Beat is divisible by 2 (and 4).
			return Config.partsPerBeat / 2;
		} else if (rhythmStepsPerBeat % 3 == 0) {
			// Beat is divisible by 3.
			return Config.partsPerBeat / 3;
		} else if (rhythmStepsPerBeat % 2 == 0) {
			// Beat is divisible by 2.
			return Config.partsPerBeat / 2;
		}
		return Config.partsPerBeat;
	}
	
	private _getMinDivision(): number {
		return Config.partsPerBeat / Config.rhythms[this._doc.song.rhythm].stepsPerBeat;
	}
	
	private _snapToMinDivision(input: number): number {
		const minDivision: number = this._getMinDivision();
		return Math.floor(input / minDivision) * minDivision;
	}
	
	private _updateCursorStatus(): void {
		this._cursor = new PatternCursor();
		
		if (this._mouseX < 0 || this._mouseX > this._editorWidth || this._mouseY < 0 || this._mouseY > this._editorHeight || this._pitchHeight <= 0) return;
		
		const partsPerPattern: number = this._getBeatsPerBar() * Config.partsPerBeat;
		const minDivision: number = this._getMinDivision();
		this._cursor.exactPart = this._mouseX / this._partWidth;
		this._cursor.part =
			Math.floor(
				Math.max(0, Math.min(partsPerPattern - minDivision, this._cursor.exactPart))
			/ minDivision) * minDivision;
		
		let mousePitch: number = this._findMousePitch(this._mouseY);
		
		if (this._doc.sustainPedalMarkingMode) {
			this._cursor.pitch = this._snapToPitch(mousePitch, 0, this._getMaxPitch());
			this._cursor.start = Math.floor(this._cursor.exactPart / 3) * 3;
			this._cursor.end = this._cursor.start + 3;
			this._cursor.valid = true;
			return;
		}
		
		if (this._pattern != null && !this._oHeld) {
			const cursorPartForMatching: number = Math.max(0, Math.min(partsPerPattern - 1, this._cursor.exactPart));
			const candidates: Note[] = [];
			for (const note of this._pattern.notes) {
				if (note.end <= cursorPartForMatching) {
					this._cursor.prevNote = note;
					this._cursor.curIndex++;
				} else if (note.start <= cursorPartForMatching && note.end > cursorPartForMatching) {
					candidates.push(note);
				} else if (note.start > cursorPartForMatching) {
					if (this._cursor.nextNote == null) this._cursor.nextNote = note;
				}
			}

			if (candidates.length > 0) {
				let bestDist: number = Number.MAX_VALUE;
				let bestNote: Note = candidates[0];
				for (const cand of candidates) {
					for (const p of cand.pitches) {
						const dist: number = Math.abs(p + 0.5 - mousePitch);
						if (dist < bestDist) {
							bestDist = dist;
							bestNote = cand;
						}
					}
				}
				this._cursor.curNote = bestNote;
				this._cursor.curIndex = this._pattern.notes.indexOf(bestNote);
			}
		}
		
		if (this._cursor.curNote != null) {
			this._cursor.start = this._cursor.curNote.start;
			this._cursor.end   = this._cursor.curNote.end;
			this._cursor.pins  = this._cursor.curNote.pins;
			
			let interval: number = 0;
			let error: number = 0;
			let prevPin: NotePin;
			let nextPin: NotePin = this._cursor.curNote.pins[0];
			for (let j: number = 1; j < this._cursor.curNote.pins.length; j++) {
				prevPin = nextPin;
				nextPin = this._cursor.curNote.pins[j];
				const leftSide:    number = this._partWidth * (this._cursor.curNote.start + prevPin.time);
				const rightSide:   number = this._partWidth * (this._cursor.curNote.start + nextPin.time);
				if (this._mouseX > rightSide) continue;
				if (this._mouseX < leftSide) throw new Error();
				const intervalRatio: number = (this._mouseX - leftSide) / (rightSide - leftSide);
				const arc: number = Math.sqrt(1.0 / Math.sqrt(4.0) - Math.pow(intervalRatio - 0.5, 2.0)) - 0.5;
				const bendHeight: number = Math.abs(nextPin.interval - prevPin.interval);
				interval = prevPin.interval * (1.0 - intervalRatio) + nextPin.interval * intervalRatio;
				error = arc * bendHeight + 0.95;
				break;
			}
			
			let minInterval: number = Number.MAX_VALUE;
			let maxInterval: number = -Number.MAX_VALUE;
			let bestDistance: number = Number.MAX_VALUE;
			for (const pin of this._cursor.curNote.pins) {
				if (minInterval > pin.interval) minInterval = pin.interval;
				if (maxInterval < pin.interval) maxInterval = pin.interval;
				const pinDistance: number = Math.abs(this._cursor.curNote.start + pin.time - this._mouseX / this._partWidth);
				if (bestDistance > pinDistance) {
					bestDistance = pinDistance;
					this._cursor.nearPinIndex = this._cursor.curNote.pins.indexOf(pin);
				}
			}
			
			mousePitch -= interval;
			this._cursor.pitch = this._snapToPitch(mousePitch, -minInterval, this._getMaxPitch() - maxInterval);
			
			// Snap to nearby existing note if present.
			if (!this._doc.song.getChannelIsNoise(this._doc.channel)) {
				let nearest: number = error;
				for (let i: number = 0; i < this._cursor.curNote.pitches.length; i++) {
					const distance: number = Math.abs(this._cursor.curNote.pitches[i] - mousePitch + 0.5);
					if (distance > nearest) continue;
					nearest = distance;
					this._cursor.pitch = this._cursor.curNote.pitches[i];
				}
			}
			
			for (let i: number = 0; i < this._cursor.curNote.pitches.length; i++) {
				if (this._cursor.curNote.pitches[i] == this._cursor.pitch) {
					this._cursor.pitchIndex = i;
					break;
				}
			}
			
			if (this._cursor.pitchIndex != -1) {
				this._cursor.overrideScrolling = true;
			} else if (this._pointers.latest.isTouch) {
				// If the cursor is in an area above an existing note pitch (or just under the top of
				// the editor), manipulate the note's volume with vertical drags instead of scrolling.
				for (let i: number = 0; i < this._cursor.curNote.pitches.length; i++) {
					const distance: number = this._cursor.curNote.pitches[i] - mousePitch + 0.5;
					if (-15.5 < distance && (distance < 0 || this._mouseY < this._editorHeight * 0.25)) {
						this._cursor.overrideScrolling = true;
						this._cursor.abovePitchIndex = i;
						break;
					}
				}
			}
		} else {
			this._cursor.pitch = this._snapToPitch(mousePitch, 0, this._getMaxPitch());
			const defaultLength: number = this._copiedPins[this._copiedPins.length-1].time;
			this._cursor.start = this._cursor.part;
			if (this._cursor.prevNote != null && this._cursor.exactPart >= this._cursor.prevNote.end - 0.01) {
				if (this._cursor.start < this._cursor.prevNote.end) {
					this._cursor.start = this._cursor.prevNote.end;
				}
			}
			this._cursor.end = Math.min(partsPerPattern, this._cursor.start + defaultLength);
			if (this._cursor.start >= this._cursor.end) {
				// Not a valid duration.
				return;
			}
			
			if (this._cursor.end - this._cursor.start == defaultLength) {
				this._cursor.pins = this._copiedPins;
			} else {
				this._cursor.pins = [];
				for (const oldPin of this._copiedPins) {
					if (oldPin.time <= this._cursor.end - this._cursor.start) {
						this._cursor.pins.push(makeNotePin(0, oldPin.time, oldPin.size));
						if (oldPin.time == this._cursor.end - this._cursor.start) break;
					} else {
						this._cursor.pins.push(makeNotePin(0, this._cursor.end - this._cursor.start, oldPin.size));
						break;
					}
				}
			}
		}
		
		this._cursor.valid = true;
	}
	
	private _cursorIsInSelection(): boolean {
		return this._cursor.valid && this._doc.selection.patternSelectionActive && this._doc.selection.patternSelectionStart <= this._cursor.exactPart && this._cursor.exactPart <= this._doc.selection.patternSelectionEnd;
	}
	
	private _cursorAtStartOfSelection(): boolean {
		return this._cursor.valid && this._doc.selection.patternSelectionActive && this._cursor.pitchIndex == -1 && this._doc.selection.patternSelectionStart - 3 <= this._cursor.exactPart && this._cursor.exactPart <= this._doc.selection.patternSelectionStart + 1.25;
	}
	
	private _cursorAtEndOfSelection(): boolean {
		return this._cursor.valid && this._doc.selection.patternSelectionActive && this._cursor.pitchIndex == -1 && this._doc.selection.patternSelectionEnd - 1.25 <= this._cursor.exactPart && this._cursor.exactPart <= this._doc.selection.patternSelectionEnd + 3;
	}
	
	private _findMousePitch(pixelY: number): number {
		return Math.max(0, Math.min(this._pitchCount - 1, this._pitchCount - (pixelY / this._pitchHeight))) + this._octaveOffset;
	}
	
	private _snapToPitch(guess: number, min: number, max: number): number {
		if (guess < min) guess = min;
		if (guess > max) guess = max;
		const scale: ReadonlyArray<boolean> = this._doc.prefs.notesOutsideScale ? Config.scales.dictionary["expert"].flags : Config.scales[this._doc.song.scale].flags;
		if (scale[Math.floor(guess) % Config.pitchesPerOctave] || this._doc.song.getChannelIsNoise(this._doc.channel)) {
			return Math.floor(guess);
		} else {
			let topPitch: number = Math.floor(guess) + 1;
			let bottomPitch: number = Math.floor(guess) - 1;
			while (!scale[topPitch % Config.pitchesPerOctave]) {
				topPitch++;
			}
			while (!scale[(bottomPitch) % Config.pitchesPerOctave]) {
				bottomPitch--;
			}
			if (topPitch > max) {
				if (bottomPitch < min) {
					return min;
				} else {
					return bottomPitch;
				}
			} else if (bottomPitch < min) {
				return topPitch;
			}
			let topRange: number = topPitch;
			let bottomRange: number = bottomPitch + 1;
			if (topPitch % Config.pitchesPerOctave == 0 || topPitch % Config.pitchesPerOctave == 7) {
				topRange -= 0.5;
			}
			if (bottomPitch % Config.pitchesPerOctave == 0 || bottomPitch % Config.pitchesPerOctave == 7) {
				bottomRange += 0.5;
			}
			return guess - bottomRange > topRange - guess ? topPitch : bottomPitch;
		}
	}
	
	private _copyPins(note: Note): void {
		this._copiedPins = [];
		for (const oldPin of note.pins) {
			this._copiedPins.push(makeNotePin(0, oldPin.time, oldPin.size));
		}
		for (let i: number = 1; i < this._copiedPins.length - 1; ) {
			if (this._copiedPins[i-1].size == this._copiedPins[i].size && 
				this._copiedPins[i].size == this._copiedPins[i+1].size)
			{
				this._copiedPins.splice(i, 1);
			} else {
				i++;
			}
		}
		this._copiedPinChannels[this._doc.channel] = this._copiedPins;
	}
	
	public movePlayheadToMouse(): boolean {
		if (this._pointers.latest.isPresent) {
			this._doc.synth.playhead = this._doc.bar + this._barOffset + (this._mouseX / this._editorWidth);
			return true;
		}
		return false;
	}
	
	public resetCopiedPins = (): void => {
		const maxDivision: number = this._getMaxDivision();
		this._copiedPinChannels.length = this._doc.song.getChannelCount();
		for (let i: number = 0; i < this._doc.song.pitchChannelCount; i++) {
			this._copiedPinChannels[i] = [makeNotePin(0, 0, Config.noteSizeMax), makeNotePin(0, maxDivision, Config.noteSizeMax)];
		}
		for (let i: number = this._doc.song.pitchChannelCount; i < this._doc.song.getChannelCount(); i++) {
			this._copiedPinChannels[i] = [makeNotePin(0, 0, Config.noteSizeMax), makeNotePin(0, maxDivision, 0)];
		}
	}
	
	private _animatePlayhead = (timestamp: number): void => {
		const playheadBar: number = Math.floor(this._doc.synth.playhead);
		
		if (this._doc.synth.playing && ((this._pattern != null && this._doc.song.getPattern(this._doc.channel, Math.floor(this._doc.synth.playhead)) == this._pattern) || Math.floor(this._doc.synth.playhead) == this._doc.bar + this._barOffset)) {
			this._svgPlayhead.setAttribute("display", "");
			const modPlayhead: number = this._doc.synth.playhead - playheadBar;
			this._playheadX = modPlayhead;
			this._svgPlayhead.setAttribute("x", "" + prettyNumber(this._playheadX * this._editorWidth - 2));
		} else {
			this._svgPlayhead.setAttribute("display", "none");
		}
		
		if (this._doc.synth.playing && (this._doc.synth.recording || this._doc.prefs.autoFollow) && this._followPlayheadBar != playheadBar) {
			// When autofollow is enabled, select the current bar (but don't record it in undo history).
			new ChangeChannelBar(this._doc, this._doc.channel, playheadBar);
			// The full interface is usually only rerendered in response to user input events, not animation events, but in this case go ahead and rerender everything.
			this._doc.renderNow();
		}
		this._followPlayheadBar = playheadBar;
		
		if (this._doc.currentPatternIsDirty) {
			this._redrawNotePatterns();
		}
		
		window.requestAnimationFrame(this._animatePlayhead);
	}
	
	private _onPointerLeave = (event: PointerEvent): void => {
		this._updatePreview();
	}
	
	private _onPointerDown = (event: PointerEvent): void => {
		const point: Point2d = event.pointer!.getPointIn(this.container);
		this._mouseX = point.x;
		this._mouseY = point.y;
		this._ctrlHeld = event.ctrlKey || event.metaKey;
		this._shiftHeld = event.shiftKey || event.pointer!.wasHeldStill;
		this._pointers.preventContextMenu = event.pointer!.isTouch;
		this._mouseXStart = this._mouseX;
		this._mouseYStart = this._mouseY;
		this._updateCursorStatus();
		if (this._doc.prefs.enableNotePreview) this._doc.synth.maintainLiveInput();
		this._updatePreview();
		const sequence: ChangeSequence = new ChangeSequence();
		this._dragChange = sequence;
		this._lastChangeWasPatternSelection = this._doc.lastChangeWas(this._changePatternSelection);
		this._doc.setProspectiveChange(this._dragChange);
		
		const isPedalAction: boolean = this._doc.sustainPedalMarkingMode || (this._shiftHeld && this._pHeld);
		if (isPedalAction) {
			sequence.append(new ChangeEnsurePatternExists(this._doc, this._doc.channel, this._doc.bar + this._barOffset));
			const pattern: Pattern | null = this._doc.getCurrentPattern(this._barOffset);
			if (pattern != null) {
				const partsPer32nd: number = 3;
				const step32: number = Math.max(0, Math.min(this._getBeatsPerBar() * 8 - 1, Math.floor(this._mouseX / (this._partWidth * partsPer32nd))));
				const mousePitch: number = this._findMousePitch(this._mouseY);
				const snappedPitch: number = this._snapToPitch(mousePitch, 0, this._getMaxPitch());
				sequence.append(new ChangeTogglePedalMarker(this._doc, pattern, step32, snappedPitch));
			}
			return;
		}
		
		if (this._cursorAtStartOfSelection()) {
			this._draggingStartOfSelection = true;
		} else if (this._cursorAtEndOfSelection()) {
			this._draggingEndOfSelection = true;
		} else if (this._shiftHeld) {
			if ((this._doc.selection.patternSelectionActive && this._cursor.pitchIndex == -1) || this._cursorIsInSelection()) {
				sequence.append(new ChangePatternSelection(this._doc, 0, 0));
			} else {
				if (this._cursor.curNote != null) {
					sequence.append(new ChangePatternSelection(this._doc, this._cursor.curNote.start, this._cursor.curNote.end));
				} else {
					const start: number = Math.max(0, Math.min((this._getBeatsPerBar() - 1) * Config.partsPerBeat, Math.floor(this._cursor.exactPart / Config.partsPerBeat) * Config.partsPerBeat));
					const end: number = start + Config.partsPerBeat;
					sequence.append(new ChangePatternSelection(this._doc, start, end));
				}
			}
		} else if (this._cursorIsInSelection()) {
			this._draggingSelectionContents = true;
		} else if (this._cursor.valid && this._cursor.curNote == null && !this._pointers.latest.isTouch) {
			// If clicking in empty space, the result will be adding a note,
			// so we can safely add it immediately. Note that if clicking on
			// or near an existing note, the result will depend on whether
			// a drag follows, so we couldn't add the note yet without being
			// confusing.
			
			this._addNewNoteAtPointer(sequence);
		}
		this._updateSelection();
	}
	
	private _addNewNoteAtPointer(sequence: ChangeSequence): void {
		sequence.append(new ChangePatternSelection(this._doc, 0, 0));
		
		const note: Note = new Note(this._cursor.pitch, this._cursor.start, this._cursor.end, Config.noteSizeMax, this._doc.song.getChannelIsNoise(this._doc.channel));
		note.pins = [];
		for (const oldPin of this._cursor.pins) {
			note.pins.push(makeNotePin(0, oldPin.time, oldPin.size));
		}
		sequence.append(new ChangeEnsurePatternExists(this._doc, this._doc.channel, this._doc.bar));
		const pattern: Pattern | null = this._doc.getCurrentPattern(this._barOffset);
		if (pattern == null) throw new Error();
		if (!this._oHeld) {
			sequence.append(new ChangeNoteTruncate(this._doc, pattern, note.start, note.end, undefined));
		}
		let insertIndex: number = 0;
		for (let i: number = 0; i < pattern.notes.length; i++) {
			if (pattern.notes[i].start > note.start) {
				insertIndex = i;
				break;
			}
			insertIndex = i + 1;
		}
		sequence.append(new ChangeNoteAdded(this._doc, pattern, note, insertIndex));
		
		if (this._doc.prefs.enableNotePreview && !this._doc.synth.playing) {
			// Play the new note out loud if enabled.
			const duration: number = Math.min(Config.partsPerBeat, this._cursor.end - this._cursor.start);
			this._doc.performance.setTemporaryPitches([this._cursor.pitch], duration);
		}
	}
	
	private _onPointerMove = (event: PointerEvent): void => {
		const point: Point2d = event.pointer!.getPointIn(this.container);
		this._mouseX = point.x;
		this._mouseY = point.y;
		
		if (this._doc.prefs.enableNotePreview) this._doc.synth.maintainLiveInput();
		
		const isPedalAction: boolean = this._doc.sustainPedalMarkingMode || (this._shiftHeld && this._pHeld);
		if (isPedalAction) {
			this._updatePreview();
			return;
		}
		
		// HACK: Undoable pattern changes rely on persistent instance
		// references. Loading song from hash via undo/redo breaks that,
		// so changes are no longer undoable and the cursor status may be
		// invalid. Abort further drag changes until the mouse is released.
		const continuousState: boolean = this._doc.lastChangeWas(this._dragChange);
		
		if (!this._mouseDragging && event.pointer!.isDown && this._cursor.valid && continuousState) {
			const dx: number = this._mouseX - this._mouseXStart;
			const dy: number = this._mouseY - this._mouseYStart;
			if (Math.sqrt(dx * dx + dy * dy) > 5) {
				this._mouseDragging = true;
				this._mouseHorizontal = Math.abs(dx) >= Math.abs(dy);
			}
		}
		
		if (this._mouseDragging && event.pointer!.isDown && this._cursor.valid && continuousState) {
			this._dragChange!.undo();
			const sequence: ChangeSequence = new ChangeSequence();
			this._dragChange = sequence;
			this._doc.setProspectiveChange(this._dragChange);
			
			const minDivision: number = this._getMinDivision();
			const currentPart: number = this._snapToMinDivision(this._mouseX / this._partWidth);
			if (this._draggingStartOfSelection) {
				sequence.append(new ChangePatternSelection(this._doc, Math.max(0, Math.min(this._getBeatsPerBar() * Config.partsPerBeat, currentPart)), this._doc.selection.patternSelectionEnd));
				this._updateSelection();
			} else if (this._draggingEndOfSelection) {
				sequence.append(new ChangePatternSelection(this._doc, this._doc.selection.patternSelectionStart, Math.max(0, Math.min(this._getBeatsPerBar() * Config.partsPerBeat, currentPart))));
				this._updateSelection();
			} else if (this._draggingSelectionContents) {
				const pattern: Pattern | null = this._doc.getCurrentPattern(this._barOffset);
				if (this._mouseDragging && pattern != null) {
					this._dragChange!.undo();
					const sequence: ChangeSequence = new ChangeSequence();
					this._dragChange = sequence;
					this._doc.setProspectiveChange(this._dragChange);
					
					const notesInScale: number = Config.scales[this._doc.song.scale].flags.filter(x=>x).length;
					const pitchRatio: number = this._doc.song.getChannelIsNoise(this._doc.channel) ? 1 : 12 / notesInScale;
					const draggedParts: number = Math.round((this._mouseX - this._mouseXStart) / (this._partWidth * minDivision)) * minDivision;
					const draggedTranspose: number = Math.round((this._mouseYStart - this._mouseY) / (this._pitchHeight * pitchRatio));
					sequence.append(new ChangeDragSelectedNotes(this._doc, this._doc.channel, pattern, draggedParts, draggedTranspose));
				}
				
			} else if (this._shiftHeld) {
				
				if (this._mouseDragging) {
					let start: number = Math.max(0, Math.min((this._getBeatsPerBar() - 1) * Config.partsPerBeat, Math.floor(this._cursor.exactPart / Config.partsPerBeat) * Config.partsPerBeat));
					let end: number = start + Config.partsPerBeat;
					if (this._cursor.curNote != null) {
						start = Math.max(start, this._cursor.curNote.start);
						end = Math.min(end, this._cursor.curNote.end);
					}
					
					// Todo: The following two conditional blocks could maybe be refactored.
					if (currentPart < start) {
						start = 0;
						const pattern: Pattern | null = this._doc.getCurrentPattern(this._barOffset);
						if (pattern != null) {
							for (let i: number = 0; i < pattern.notes.length; i++) {
								if (pattern.notes[i].start <= currentPart) {
									start = pattern.notes[i].start;
								}
								if (pattern.notes[i].end <= currentPart) {
									start = pattern.notes[i].end;
								}
							}
						}
						for (let beat: number = 0; beat <= this._getBeatsPerBar(); beat++) {
							const part: number = beat * Config.partsPerBeat;
							if (start <= part && part <= currentPart) {
								start = part;
							}
						}
					}
					
					if (currentPart > end) {
						end = Config.partsPerBeat * this._getBeatsPerBar();
						const pattern: Pattern | null = this._doc.getCurrentPattern(this._barOffset);
						if (pattern != null) {
							for (let i: number = 0; i < pattern.notes.length; i++) {
								if (pattern.notes[i].start >= currentPart) {
									end = pattern.notes[i].start;
									break;
								}
								if (pattern.notes[i].end >= currentPart) {
									end = pattern.notes[i].end;
									break;
								}
							}
						}
						for (let beat: number = 0; beat <= this._getBeatsPerBar(); beat++) {
							const part: number = beat * Config.partsPerBeat;
							if (currentPart < part && part < end) {
								end = part;
							}
						}
					}
					
					sequence.append(new ChangePatternSelection(this._doc, start, end));
					this._updateSelection();
				}
			} else {
				
				if (this._cursor.curNote == null) {
					sequence.append(new ChangePatternSelection(this._doc, 0, 0));
					
					let backwards: boolean;
					let directLength: number;
					if (currentPart < this._cursor.start) {
						backwards = true;
						directLength = this._cursor.start - currentPart;
					} else {
						backwards = false;
						directLength = currentPart - this._cursor.start + minDivision;
					}
					
					let defaultLength: number = minDivision;
					for (let i: number = minDivision; i <= this._getBeatsPerBar() * Config.partsPerBeat; i += minDivision) {
						if (minDivision == 1) {
							if (i < 5) {
								// Allow small lengths.
							} else if (i <= Config.partsPerBeat / 2.0) {
								if (i % 3 != 0 && i % 4 != 0) {
									continue;
								}
							} else if (i <= Config.partsPerBeat * 1.5) {
								if (i % 6 != 0 && i % 8 != 0) {
									continue;
								}
							} else if (i % Config.partsPerBeat != 0) {
								continue;
							}
						} else {
							if (i >= 5 * minDivision &&
								i % Config.partsPerBeat != 0 &&
								i != Config.partsPerBeat * 3.0 / 4.0 &&
								i != Config.partsPerBeat * 3.0 / 2.0 &&
								i != Config.partsPerBeat * 4.0 / 3.0)
							{
								continue;
							}
						}
						
						const blessedLength: number = i;
						if (blessedLength == directLength) {
							defaultLength = blessedLength;
							break;
						}
						if (blessedLength < directLength) {
							defaultLength = blessedLength;
						}
						
						if (blessedLength > directLength) {
							if (defaultLength < directLength - minDivision) {
								defaultLength = blessedLength;
							}
							break;
						}
					}
					
					let start: number;
					let end: number;
					if (backwards) {
						end = this._cursor.start;
						start = end - defaultLength;
					} else {
						start = this._cursor.start;
						end = start + defaultLength;
					}
					const continuesLastPattern: boolean = (start < 0);
					if (start < 0) start = 0;
					if (end > this._getBeatsPerBar() * Config.partsPerBeat) end = this._getBeatsPerBar() * Config.partsPerBeat;
					
					if (start < end) {
						sequence.append(new ChangeEnsurePatternExists(this._doc, this._doc.channel, this._doc.bar));
						const pattern: Pattern | null = this._doc.getCurrentPattern(this._barOffset);
						if (pattern == null) throw new Error();
						if (!this._oHeld) {
							sequence.append(new ChangeNoteTruncate(this._doc, pattern, start, end, undefined));
						}
						let i: number;
						for (i = 0; i < pattern.notes.length; i++) {
							if (pattern.notes[i].start > start) break;
						}
						const theNote: Note = new Note(this._cursor.pitch, start, end, Config.noteSizeMax, this._doc.song.getChannelIsNoise(this._doc.channel));
						theNote.continuesLastPattern = continuesLastPattern;
						sequence.append(new ChangeNoteAdded(this._doc, pattern, theNote, i));
						this._copyPins(theNote);
					
						this._dragTime = backwards ? start : end;
						this._dragPitch = this._cursor.pitch;
						this._dragSize = theNote.pins[backwards ? 0 : 1].size;
						this._dragVisible = true;
					}
					
					this._pattern = this._doc.getCurrentPattern(this._barOffset);
				} else if (this._mouseHorizontal) {
					sequence.append(new ChangePatternSelection(this._doc, 0, 0));
					
					const shift: number = (this._mouseX - this._mouseXStart) / this._partWidth;
					
					const shiftedPin: NotePin = this._cursor.curNote.pins[this._cursor.nearPinIndex];
					let shiftedTime: number = Math.round((this._cursor.curNote.start + shiftedPin.time + shift) / minDivision) * minDivision;
					const continuesLastPattern: boolean = (shiftedTime < 0.0);
					if (shiftedTime < 0) shiftedTime = 0;
					if (shiftedTime > this._getBeatsPerBar() * Config.partsPerBeat) shiftedTime = this._getBeatsPerBar() * Config.partsPerBeat;
					
					if (this._pattern == null) throw new Error();
					
					if (shiftedTime <= this._cursor.curNote.start && this._cursor.nearPinIndex == this._cursor.curNote.pins.length - 1 ||
						shiftedTime >= this._cursor.curNote.end   && this._cursor.nearPinIndex == 0)
					{
						const noteIndex: number = this._pattern.notes.indexOf(this._cursor.curNote);
						const deleteIndex: number = (noteIndex != -1) ? noteIndex : this._cursor.curIndex;
						sequence.append(new ChangeNoteAdded(this._doc, this._pattern, this._cursor.curNote, deleteIndex, true));
						
						this._dragVisible = false;
					} else {
						const start: number = Math.min(this._cursor.curNote.start, shiftedTime);
						const   end: number = Math.max(this._cursor.curNote.end,   shiftedTime);
						
						this._dragTime = shiftedTime;
						this._dragPitch = this._cursor.curNote.pitches[this._cursor.pitchIndex == -1 ? 0 : this._cursor.pitchIndex] + this._cursor.curNote.pins[this._cursor.nearPinIndex].interval;
						this._dragSize = this._cursor.curNote.pins[this._cursor.nearPinIndex].size;
						this._dragVisible = true;
						
						if (!this._oHeld) {
							sequence.append(new ChangeNoteTruncate(this._doc, this._pattern, start, end, this._cursor.curNote));
						}
						sequence.append(new ChangePinTime(this._doc, this._cursor.curNote, this._cursor.nearPinIndex, shiftedTime, continuesLastPattern));
						this._copyPins(this._cursor.curNote);
					}
				} else if (this._cursor.pitchIndex == -1) {
					sequence.append(new ChangePatternSelection(this._doc, 0, 0));
					
					const bendPart: number = 
						Math.max(this._cursor.curNote.start,
							Math.min(this._cursor.curNote.end,
								Math.round(this._mouseX / (this._partWidth * minDivision)) * minDivision
							)
						) - this._cursor.curNote.start;
					
					let prevPin: NotePin;
					let nextPin: NotePin = this._cursor.curNote.pins[0];
					let bendSize: number = 0;
					let bendInterval: number = 0;
					for (let i: number = 1; i < this._cursor.curNote.pins.length; i++) {
						prevPin = nextPin;
						nextPin = this._cursor.curNote.pins[i];
						if (bendPart > nextPin.time) continue;
						if (bendPart < prevPin.time) throw new Error();
						const sizeRatio: number = (bendPart - prevPin.time) / (nextPin.time - prevPin.time);
						bendSize = Math.round(prevPin.size * (1.0 - sizeRatio) + nextPin.size * sizeRatio + ((this._mouseYStart - this._mouseY) / (75.0 / Config.noteSizeMax)));
						if (bendSize < 0) bendSize = 0;
						if (bendSize > Config.noteSizeMax) bendSize = Config.noteSizeMax;
						bendInterval = this._snapToPitch(Math.round(prevPin.interval * (1.0 - sizeRatio) + nextPin.interval * sizeRatio + this._cursor.curNote.pitches[0]), 0, this._getMaxPitch()) - this._cursor.curNote.pitches[0];
						break;
					}
					
					this._dragTime = this._cursor.curNote.start + bendPart;
					this._dragPitch = this._cursor.curNote.pitches[this._cursor.abovePitchIndex] + bendInterval;
					this._dragSize = bendSize;
					this._dragVisible = true;
					
					sequence.append(new ChangeSizeBend(this._doc, this._cursor.curNote, bendPart, bendSize, bendInterval, this._ctrlHeld));
					this._copyPins(this._cursor.curNote);
				} else {
					sequence.append(new ChangePatternSelection(this._doc, 0, 0));
					
					this._dragSize = this._cursor.curNote.pins[this._cursor.nearPinIndex].size;
					
					if (this._pattern == null) throw new Error();
					
					let bendStart: number;
					let bendEnd: number;
					if (this._mouseX >= this._mouseXStart) {
						bendStart = Math.max(this._cursor.curNote.start, this._cursor.part);
						bendEnd   = currentPart + minDivision;
					} else {
						bendStart = Math.min(this._cursor.curNote.end, this._cursor.part + minDivision);
						bendEnd   = currentPart;
					}
					if (bendEnd < 0) bendEnd = 0;
					if (bendEnd > this._getBeatsPerBar() * Config.partsPerBeat) bendEnd = this._getBeatsPerBar() * Config.partsPerBeat;
					if (!this._oHeld) {
						if (bendEnd > this._cursor.curNote.end) {
							sequence.append(new ChangeNoteTruncate(this._doc, this._pattern, this._cursor.curNote.start, bendEnd, this._cursor.curNote));
						}
						if (bendEnd < this._cursor.curNote.start) {
							sequence.append(new ChangeNoteTruncate(this._doc, this._pattern, bendEnd, this._cursor.curNote.end, this._cursor.curNote));
						}
					}
					
					let minPitch: number = Number.MAX_VALUE;
					let maxPitch: number = -Number.MAX_VALUE;
					for (const pitch of this._cursor.curNote.pitches) {
						if (minPitch > pitch) minPitch = pitch;
						if (maxPitch < pitch) maxPitch = pitch;
					}
					minPitch -= this._cursor.curNote.pitches[this._cursor.pitchIndex];
					maxPitch -= this._cursor.curNote.pitches[this._cursor.pitchIndex];
					const bendTo: number = this._snapToPitch(this._findMousePitch(this._mouseY), -minPitch, this._getMaxPitch() - maxPitch);
					sequence.append(new ChangePitchBend(this._doc, this._cursor.curNote, bendStart, bendEnd, bendTo, this._cursor.pitchIndex));
					this._copyPins(this._cursor.curNote);
					
					this._dragTime = bendEnd;
					this._dragPitch = bendTo;
					this._dragVisible = true;
				}
			}
		}
		
		if (!(event.pointer!.isDown && this._cursor.valid && continuousState)) {
			this._updateCursorStatus();
			this._pointers.preventTouchGestureScrolling = (this._cursor.valid && this._cursor.overrideScrolling) || this._cursorIsInSelection();
			this._pointers.deferInitialEvents = event.pointer!.isTouch;
			this._updatePreview();
		}
	}
	
	private _onPointerUp = (event: PointerEvent | null): void => {
		if (!this._cursor.valid) return;
		
		const continuousState: boolean = this._doc.lastChangeWas(this._dragChange);
		const isPedalAction: boolean = this._doc.sustainPedalMarkingMode || (this._shiftHeld && this._pHeld);
		if (isPedalAction) {
			if (continuousState && this._dragChange != null && !this._dragChange.isNoop()) {
				this._doc.record(this._dragChange);
			}
			this._dragChange = null;
			this._mouseDragging = false;
			this._updateCursorStatus();
			this._updatePreview();
			return;
		}
		if (continuousState && this._dragChange != null) {
			
			if (this._draggingSelectionContents) {
				this._doc.record(this._dragChange);
				this._dragChange = null;
			} else if (this._draggingStartOfSelection || this._draggingEndOfSelection || this._shiftHeld) {
				this._setPatternSelection(this._dragChange);
				this._dragChange = null;
			} else if (this._mouseDragging || !this._dragChange.isNoop()) {
				this._doc.record(this._dragChange);
				this._dragChange = null;
			} else if (this._cursor.curNote == null) {
				if (this._pointers.latest.isTouch) {
					// If in touch mode, we can't add a new note on press because the
					// touch may turn into a scroll, so add it on release instead.
					const sequence: ChangeSequence = new ChangeSequence();
					this._addNewNoteAtPointer(sequence);
					this._doc.record(sequence);
				}
			} else {
				const pattern: Pattern | null = this._pattern ?? this._doc.getCurrentPattern(this._barOffset);
				if (pattern == null) throw new Error();
				
				const sequence: ChangeSequence = new ChangeSequence();
				sequence.append(new ChangePatternSelection(this._doc, 0, 0));
				
				if (this._cursor.pitchIndex == -1) {
					if (this._cursor.curNote.pitches.length == Config.maxChordSize) {
						sequence.append(new ChangePitchAdded(this._doc, this._cursor.curNote, this._cursor.curNote.pitches[0], 0, true));
					}
					sequence.append(new ChangePitchAdded(this._doc, this._cursor.curNote, this._cursor.pitch, this._cursor.curNote.pitches.length));
					this._copyPins(this._cursor.curNote);
					
					if (this._doc.prefs.enableNotePreview && !this._doc.synth.playing) {
						const duration: number = Math.min(Config.partsPerBeat, this._cursor.end - this._cursor.start);
						this._doc.performance.setTemporaryPitches(this._cursor.curNote.pitches, duration);
					}
				} else {
					if (this._cursor.curNote.pitches.length == 1) {
						const noteIndex: number = pattern.notes.indexOf(this._cursor.curNote);
						const deleteIndex: number = (noteIndex != -1) ? noteIndex : this._cursor.curIndex;
						sequence.append(new ChangeNoteAdded(this._doc, pattern, this._cursor.curNote, deleteIndex, true));
					} else {
						const pitchIndex: number = (this._cursor.pitchIndex != -1) ? this._cursor.pitchIndex : this._cursor.curNote.pitches.indexOf(this._cursor.pitch);
						sequence.append(new ChangePitchAdded(this._doc, this._cursor.curNote, this._cursor.pitch, pitchIndex, true));
					}
				}
				
				this._doc.record(sequence);
			}
		}
		
		this._dragChange = null;
		this._mouseDragging = false;
		this._draggingStartOfSelection = false;
		this._draggingEndOfSelection = false;
		this._draggingSelectionContents = false;
		this._lastChangeWasPatternSelection = false;
		this._updateCursorStatus();
		this._updatePreview();
	}
	
	private _onPointerCancel = (event: PointerEvent | null): void => {
		const continuousState: boolean = this._doc.lastChangeWas(this._dragChange);
		if (continuousState && this._dragChange != null) {
			this._dragChange.undo();
		}
		this._dragChange = null;
		this._mouseDragging = false;
		this._draggingStartOfSelection = false;
		this._draggingEndOfSelection = false;
		this._draggingSelectionContents = false;
		this._lastChangeWasPatternSelection = false;
		this._updateCursorStatus();
		this._updatePreview();
	}
	
	private _setPatternSelection(change: UndoableChange): void {
		this._changePatternSelection = change;
		// Don't erase existing redo history just to change pattern selection.
		if (!this._doc.hasRedoHistory()) {
			this._doc.record(this._changePatternSelection, this._lastChangeWasPatternSelection);
		}
	}
	
	private _updatePreview(): void {
		if (this._pointers.latest.isTouch) {
			if (!this._pointers.latest.isDown || !this._cursor.valid  || !this._mouseDragging || !this._dragVisible || this._shiftHeld || this._draggingStartOfSelection || this._draggingEndOfSelection || this._draggingSelectionContents) {
				this._svgPreview.setAttribute("display", "none");
			} else {
				this._svgPreview.setAttribute("display", "");
				
				const x: number = this._partWidth * this._dragTime;
				const y: number = this._pitchToPixelHeight(this._dragPitch - this._octaveOffset);
				const radius: number = this._pitchHeight / 2;
				const width: number = 80;
				const height: number = 60;
				//this._drawNote(this._svgPreview, this._cursor.pitch, this._cursor.start, this._cursor.pins, this._pitchHeight / 2 + 1, true, this._octaveOffset);
				
				let pathString: string = "";
				
				const sizeMax: number = Config.noteSizeMax;
				pathString += "M " + prettyNumber(x)         + " " + prettyNumber(y - radius * (this._dragSize / sizeMax)) + " ";
				pathString += "L " + prettyNumber(x)         + " " + prettyNumber(y - radius * (this._dragSize / sizeMax) - height) + " ";
				pathString += "M " + prettyNumber(x)         + " " + prettyNumber(y + radius * (this._dragSize / sizeMax)) + " ";
				pathString += "L " + prettyNumber(x)         + " " + prettyNumber(y + radius * (this._dragSize / sizeMax) + height) + " ";
				pathString += "M " + prettyNumber(x)         + " " + prettyNumber(y - radius * (this._dragSize / sizeMax)) + " ";
				pathString += "L " + prettyNumber(x + width) + " " + prettyNumber(y - radius * (this._dragSize / sizeMax)) + " ";
				pathString += "M " + prettyNumber(x)         + " " + prettyNumber(y + radius * (this._dragSize / sizeMax)) + " ";
				pathString += "L " + prettyNumber(x + width) + " " + prettyNumber(y + radius * (this._dragSize / sizeMax)) + " ";
				pathString += "M " + prettyNumber(x)         + " " + prettyNumber(y - radius * (this._dragSize / sizeMax)) + " ";
				pathString += "L " + prettyNumber(x - width) + " " + prettyNumber(y - radius * (this._dragSize / sizeMax)) + " ";
				pathString += "M " + prettyNumber(x)         + " " + prettyNumber(y + radius * (this._dragSize / sizeMax)) + " ";
				pathString += "L " + prettyNumber(x - width) + " " + prettyNumber(y + radius * (this._dragSize / sizeMax)) + " ";
				
				this._svgPreview.setAttribute("d", pathString);
			}
		} else {
			if (!this._pointers.latest.isPresent || this._pointers.latest.isDown || !this._cursor.valid) {
				this._svgPreview.setAttribute("display", "none");
			} else {
				this._svgPreview.setAttribute("display", "");
				
				if (this._doc.sustainPedalMarkingMode) {
					const partsPer32nd: number = 3;
					const step32: number = Math.max(0, Math.min(this._getBeatsPerBar() * 8 - 1, Math.floor(this._mouseX / (this._partWidth * partsPer32nd))));
					const cursorX: number = this._partWidth * (step32 * partsPer32nd);
					const cursorW: number = this._partWidth * partsPer32nd;
					const cursorY: number = this._pitchToPixelHeight(this._cursor.pitch - this._octaveOffset) - this._pitchHeight / 2;
					const cursorH: number = this._pitchHeight;

					const left: string = prettyNumber(cursorX + 0.5);
					const right: string = prettyNumber(cursorX + cursorW - 0.5);
					const top: string = prettyNumber(cursorY + 0.5);
					const bottom: string = prettyNumber(cursorY + cursorH - 0.5);

					this._svgPreview.setAttribute("d", "M " + left + " " + top + " L " + right + " " + top + " L " + right + " " + bottom + " L " + left + " " + bottom + " Z");
					this._svgPreview.setAttribute("stroke", "#FFFFFF");
					this._svgPreview.setAttribute("stroke-width", "1.5");
					this._svgPreview.setAttribute("fill", "none");
				} else if (this._cursorAtStartOfSelection()) {
					this._svgPreview.setAttribute("stroke", ColorConfig.hoverPreview);
					this._svgPreview.setAttribute("stroke-width", "2");
					const center: number = this._partWidth * this._doc.selection.patternSelectionStart;
					const left: string = prettyNumber(center - 4);
					const right: string = prettyNumber(center + 4);
					const bottom: number = this._pitchToPixelHeight(-0.5);
					this._svgPreview.setAttribute("d", "M " + left + " 0 L " + left + " " + bottom + " L " + right + " " + bottom + " L " + right + " 0 z");
				} else if (this._cursorAtEndOfSelection()) {
					this._svgPreview.setAttribute("stroke", ColorConfig.hoverPreview);
					this._svgPreview.setAttribute("stroke-width", "2");
					const center: number = this._partWidth * this._doc.selection.patternSelectionEnd;
					const left: string = prettyNumber(center - 4);
					const right: string = prettyNumber(center + 4);
					const bottom: number = this._pitchToPixelHeight(-0.5);
					this._svgPreview.setAttribute("d", "M " + left + " 0 L " + left + " " + bottom + " L " + right + " " + bottom + " L " + right + " 0 z");
				} else if (this._cursorIsInSelection()) {
					this._svgPreview.setAttribute("stroke", ColorConfig.hoverPreview);
					this._svgPreview.setAttribute("stroke-width", "2");
					const left: string = prettyNumber(this._partWidth * this._doc.selection.patternSelectionStart - 2);
					const right: string = prettyNumber(this._partWidth * this._doc.selection.patternSelectionEnd + 2);
					const bottom: number = this._pitchToPixelHeight(-0.5);
					this._svgPreview.setAttribute("d", "M " + left + " 0 L " + left + " " + bottom + " L " + right + " " + bottom + " L " + right + " 0 z");
				} else {
					this._svgPreview.setAttribute("stroke", ColorConfig.hoverPreview);
					this._svgPreview.setAttribute("stroke-width", "2");
					this._drawNote(this._svgPreview, this._cursor.pitch, this._cursor.start, this._cursor.pins, this._pitchHeight / 2 + 1, true, this._octaveOffset);
				}
			}
		}
	}
	
	private _updateSelection(): void {
		if (this._doc.selection.patternSelectionActive) {
			this._selectionRect.setAttribute("display", "");
			this._selectionRect.setAttribute("x", String(this._partWidth * this._doc.selection.patternSelectionStart));
			this._selectionRect.setAttribute("width", String(this._partWidth * (this._doc.selection.patternSelectionEnd - this._doc.selection.patternSelectionStart)));
		} else {
			this._selectionRect.setAttribute("display", "none");
		}
	}
	
	public render(): void {
		const nextPattern: Pattern | null = this._doc.getCurrentPattern(this._barOffset);
		if (this._pattern != nextPattern && this._pattern != null) {
			this._dragChange = null;
			this._pointers.latest.cancel();
		}
		this._pattern = nextPattern;
		
		const beatsPerBar: number = this._getBeatsPerBar();
		this._editorWidth = this.container.clientWidth;
		this._editorHeight = this.container.clientHeight;
		this._partWidth = this._editorWidth / (beatsPerBar * Config.partsPerBeat);
		this._pitchCount = this._doc.song.getChannelIsNoise(this._doc.channel) ? Config.drumCount : this._doc.getVisiblePitchCount();
		this._pitchHeight = this._editorHeight / this._pitchCount;
		this._octaveOffset = this._doc.getBaseVisibleOctave(this._doc.channel) * Config.pitchesPerOctave;
		
		if (this._renderedRhythm != this._doc.song.rhythm || 
			this._renderedPitchChannelCount != this._doc.song.pitchChannelCount || 
			this._renderedNoiseChannelCount != this._doc.song.noiseChannelCount)
		{
			this._renderedRhythm = this._doc.song.rhythm;
			this._renderedPitchChannelCount = this._doc.song.pitchChannelCount;
			this._renderedNoiseChannelCount = this._doc.song.noiseChannelCount;
			this.resetCopiedPins();
		}
		
		this._copiedPins = this._copiedPinChannels[this._doc.channel];
		
		if (this._renderedWidth != this._editorWidth || this._renderedHeight != this._editorHeight) {
			this._renderedWidth = this._editorWidth;
			this._renderedHeight = this._editorHeight;
			this._svgBackground.setAttribute("width", "" + this._editorWidth);
			this._svgBackground.setAttribute("height", "" + this._editorHeight);
			this._svgPlayhead.setAttribute("height", "" + this._editorHeight);
			this._selectionRect.setAttribute("y", "0");
			this._selectionRect.setAttribute("height", "" + this._editorHeight);
		}
		
		const beatWidth = this._editorWidth / beatsPerBar;
		if (this._renderedBeatWidth != beatWidth || this._renderedPitchHeight != this._pitchHeight) {
			this._renderedBeatWidth = beatWidth;
			this._renderedPitchHeight = this._pitchHeight;
			this._svgNoteBackground.setAttribute("width", "" + beatWidth);
			this._svgNoteBackground.setAttribute("height", "" + (this._pitchHeight * Config.pitchesPerOctave));
			this._svgDrumBackground.setAttribute("width", "" + beatWidth);
			this._svgDrumBackground.setAttribute("height", "" + this._pitchHeight);
			this._backgroundDrumRow.setAttribute("width", "" + (beatWidth - 2));
			this._backgroundDrumRow.setAttribute("height", "" + (this._pitchHeight - 2));
			for (let j: number = 0; j < Config.pitchesPerOctave; j++) {
				const rectangle: SVGRectElement = this._backgroundPitchRows[j];
				const y: number = (Config.pitchesPerOctave - j) % Config.pitchesPerOctave;
				rectangle.setAttribute("width", "" + (beatWidth - 2));
				rectangle.setAttribute("y", "" + (y * this._pitchHeight + 1));
				rectangle.setAttribute("height", "" + (this._pitchHeight - 2));
			}
		}
		
		if (this._interactive) {
			if (!this._pointers.latest.isDown) this._updateCursorStatus();
			this._updatePreview();
			this._updateSelection();
		}
		
		if (this._renderedFifths != this._doc.prefs.showFifth) {
			this._renderedFifths = this._doc.prefs.showFifth;
			this._backgroundPitchRows[7].setAttribute("fill", this._doc.prefs.showFifth ? ColorConfig.fifthNote : ColorConfig.pitchBackground);
		}
		
		for (let j: number = 0; j < Config.pitchesPerOctave; j++) {
			this._backgroundPitchRows[j].style.visibility = Config.scales[this._doc.song.scale].flags[j] ? "visible" : "hidden";
		}
		
		if (this._doc.song.getChannelIsNoise(this._doc.channel)) {
			if (!this._renderedDrums) {
				this._renderedDrums = true;
				this._svgBackground.setAttribute("fill", "url(#patternEditorDrumBackground" + this._barOffset + ")");
			}
		} else {
			if (this._renderedDrums) {
				this._renderedDrums = false;
				this._svgBackground.setAttribute("fill", "url(#patternEditorNoteBackground" + this._barOffset + ")");
			}
		}
		
		this._redrawNotePatterns();
	}
	
	private _redrawNotePatterns(): void {
		this._svgNoteContainer = makeEmptyReplacementElement(this._svgNoteContainer);
		
		if (this._doc.prefs.showChannels) {
			for (let channel: number = this._doc.song.getChannelCount() - 1; channel >= 0; channel--) {
				if (channel == this._doc.channel) continue;
				if (this._doc.song.getChannelIsNoise(channel) != this._doc.song.getChannelIsNoise(this._doc.channel)) continue;
				
				const pattern2: Pattern | null = this._doc.song.getPattern(channel, this._doc.bar + this._barOffset);
				if (pattern2 == null) continue;
				
				const octaveOffset: number = this._doc.getBaseVisibleOctave(channel) * Config.pitchesPerOctave;
				for (const note of pattern2.notes) {
					for (const pitch of note.pitches) {
						const notePath: SVGPathElement = SVG.path();
						notePath.setAttribute("fill", ColorConfig.getChannelColor(this._doc.song, channel).secondaryNote);
						notePath.setAttribute("pointer-events", "none");
						this._drawNote(notePath, pitch, note.start, note.pins, this._pitchHeight * 0.19, false, octaveOffset);
						this._svgNoteContainer.appendChild(notePath);
					}
				}
			}
		}
		
		if (this._pattern != null) {
			const channel = this._doc.song.channels[this._doc.channel];
			channel.syncSubChannels();
			const barPatternIndex = channel.bars[this._doc.bar + this._barOffset];
			const mainVoicePat = (barPatternIndex > 0 && channel.mainVoicePatterns[barPatternIndex - 1]) ? channel.mainVoicePatterns[barPatternIndex - 1] : null;

			const subVoiceColors = [
				{ primary: "#FF9A3C", secondary: "#C86000" }, // Voice 1: Orange/Coral
				{ primary: "#FF60D0", secondary: "#C00090" }, // Voice 2: Neon Magenta
				{ primary: "#B070FF", secondary: "#7020C0" }, // Voice 3: Electric Violet
				{ primary: "#30F0B0", secondary: "#009060" }, // Voice 4: Mint
				{ primary: "#FFD430", secondary: "#C09000" }, // Voice 5: Gold
				{ primary: "#FF4D6D", secondary: "#B00020" }, // Voice 6: Ruby
				{ primary: "#40A8FF", secondary: "#0060C0" }, // Voice 7: Sky Blue
			];

			const instrument: Instrument = channel.instruments[this._doc.getCurrentInstrument()];
			const chord: Chord = instrument.getChord();
			const transition: Transition = instrument.getTransition();
			const displayNumberedChords: boolean = chord.customInterval || chord.arpeggiates || chord.strumParts > 0 || transition.slides;

			for (const note of this._pattern.notes) {
				let voiceIndex = 0; // 0 = main voice
				if (mainVoicePat != null) {
					const isMain = mainVoicePat.notes.some(mNote =>
						mNote.start === note.start &&
						mNote.end === note.end &&
						mNote.pitches.length === note.pitches.length &&
						mNote.pitches.every((p, idx) => p === note.pitches[idx])
					);
					if (!isMain) {
						for (let v = 0; v < channel.subChannels.length; v++) {
							const subNotes = channel.subChannels[v].patterns[barPatternIndex - 1]?.notes;
							if (subNotes && subNotes.some(sNote =>
								sNote.start === note.start &&
								sNote.end === note.end &&
								sNote.pitches.length === note.pitches.length &&
								sNote.pitches.every((p, idx) => p === note.pitches[idx])
							)) {
								voiceIndex = v + 1;
								break;
							}
						}
						if (voiceIndex === 0) voiceIndex = 1;
					}
				}

				const isSubChannel = voiceIndex > 0;
				const primaryColor = isSubChannel
					? subVoiceColors[(voiceIndex - 1) % subVoiceColors.length].primary
					: ColorConfig.getChannelColor(this._doc.song, this._doc.channel).primaryNote;
				const secondaryColor = isSubChannel
					? subVoiceColors[(voiceIndex - 1) % subVoiceColors.length].secondary
					: ColorConfig.getChannelColor(this._doc.song, this._doc.channel).secondaryNote;

				for (let i: number = 0; i < note.pitches.length; i++) {
					const pitch: number = note.pitches[i];
					let notePath: SVGPathElement = SVG.path();
					notePath.setAttribute("fill", secondaryColor);
					notePath.setAttribute("pointer-events", "none");
					this._drawNote(notePath, pitch, note.start, note.pins, this._pitchHeight / 2 + 1, false, this._octaveOffset);
					this._svgNoteContainer.appendChild(notePath);

					notePath = SVG.path();
					notePath.setAttribute("fill", primaryColor);
					notePath.setAttribute("pointer-events", "none");
					if (isSubChannel) {
						notePath.setAttribute("stroke", "#FFFFFF");
						notePath.setAttribute("stroke-width", "1.5");
						notePath.setAttribute("stroke-dasharray", "3, 2");
					}
					this._drawNote(notePath, pitch, note.start, note.pins, this._pitchHeight / 2 + 1, true, this._octaveOffset);
					this._svgNoteContainer.appendChild(notePath);

					let indicatorOffset: number = 2;

					if (isSubChannel) {
						const subTag: SVGTextElement = SVG.text();
						subTag.setAttribute("x", "" + prettyNumber(this._partWidth * note.start + indicatorOffset));
						subTag.setAttribute("y", "" + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset)));
						subTag.setAttribute("font-size", "10");
						subTag.setAttribute("font-weight", "bold");
						subTag.setAttribute("fill", "#FFFFFF");
						subTag.setAttribute("text-anchor", "start");
						subTag.setAttribute("dominant-baseline", "central");
						subTag.setAttribute("pointer-events", "none");
						subTag.textContent = "S" + voiceIndex;
						this._svgNoteContainer.appendChild(subTag);
						indicatorOffset += 14;
					}

					if (note.continuesLastPattern) {
						const arrowHeight: number = Math.min(this._pitchHeight, 20);
						let arrowPath: string;
						arrowPath  = "M " + prettyNumber(this._partWidth * note.start + indicatorOffset)      + " " + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset) - 0.1 * arrowHeight);
						arrowPath += "L " + prettyNumber(this._partWidth * note.start + indicatorOffset)      + " " + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset) + 0.1 * arrowHeight);
						arrowPath += "L " + prettyNumber(this._partWidth * note.start + indicatorOffset + 4)  + " " + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset) + 0.1 * arrowHeight);
						arrowPath += "L " + prettyNumber(this._partWidth * note.start + indicatorOffset + 4)  + " " + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset) + 0.3 * arrowHeight);
						arrowPath += "L " + prettyNumber(this._partWidth * note.start + indicatorOffset + 12) + " " + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset));
						arrowPath += "L " + prettyNumber(this._partWidth * note.start + indicatorOffset + 4)  + " " + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset) - 0.3 * arrowHeight);
						arrowPath += "L " + prettyNumber(this._partWidth * note.start + indicatorOffset + 4)  + " " + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset) - 0.1 * arrowHeight);
						const arrow: SVGPathElement = SVG.path();
						arrow.setAttribute("d", arrowPath);
						arrow.setAttribute("fill", ColorConfig.invertedText);
						this._svgNoteContainer.appendChild(arrow);
						indicatorOffset += 12;
					}

					if (note.pitches.length > 1) {
						if (displayNumberedChords) {
							const oscillatorLabel: SVGTextElement = SVG.text();
							oscillatorLabel.setAttribute("x", "" + prettyNumber(this._partWidth * note.start + indicatorOffset));
							oscillatorLabel.setAttribute("y", "" + prettyNumber(this._pitchToPixelHeight(pitch - this._octaveOffset)));
							oscillatorLabel.setAttribute("width", "30");
							oscillatorLabel.setAttribute("fill", ColorConfig.invertedText);
							oscillatorLabel.setAttribute("text-anchor", "start");
							oscillatorLabel.setAttribute("dominant-baseline", "central");
							oscillatorLabel.setAttribute("pointer-events", "none");
							oscillatorLabel.textContent = "" + (i + 1);
							this._svgNoteContainer.appendChild(oscillatorLabel);
						}
					}
				}
			}
		}
		
		if (this._pattern != null && this._pattern.pedalMarkers != null && this._pattern.pedalMarkers.length > 0) {
			const partsPer32nd: number = 3;
			const totalSteps: number = this._getBeatsPerBar() * 8;
			
			// Draw individual 32nd-note pedal marker boxes on pitch grid
			for (let i = 0; i < this._pattern.pedalMarkers.length; i++) {
				const marker = this._pattern.pedalMarkers[i];
				const xStart = this._partWidth * (marker.step32 * partsPer32nd);
				const pitchY = this._pitchToPixelHeight(marker.pitch - this._octaveOffset) - this._pitchHeight / 2;
				
				const markerBox = SVG.rect({
					x: prettyNumber(xStart + 0.5),
					y: prettyNumber(pitchY + 0.5),
					width: prettyNumber(this._partWidth * partsPer32nd - 1),
					height: prettyNumber(this._pitchHeight - 1),
					fill: "rgba(255, 255, 255, 0.25)",
					stroke: "#FFFFFF",
					"stroke-width": "1.5",
					"pointer-events": "none"
				});
				this._svgNoteContainer.appendChild(markerBox);

				const isPedalOn = (i % 2 === 0);
				const markLabel = SVG.text({
					x: prettyNumber(xStart + (this._partWidth * partsPer32nd) / 2),
					y: prettyNumber(pitchY + this._pitchHeight / 2 + 1),
					fill: "#FFFFFF",
					"font-size": "8",
					"font-weight": "bold",
					"text-anchor": "middle",
					"dominant-baseline": "central",
					"pointer-events": "none"
				});
				markLabel.textContent = isPedalOn ? "▼" : "▲";
				this._svgNoteContainer.appendChild(markLabel);
			}

			// Draw sustained bottom brackets and highlights between ON and OFF markers
			for (let i = 0; i < this._pattern.pedalMarkers.length; i += 2) {
				const startStep = this._pattern.pedalMarkers[i].step32;
				const endStep = (i + 1 < this._pattern.pedalMarkers.length) ? this._pattern.pedalMarkers[i + 1].step32 : totalSteps;
				const xStart = this._partWidth * (startStep * partsPer32nd);
				const xEnd = this._partWidth * (endStep * partsPer32nd);
				
				const colHighlight = SVG.rect({
					x: prettyNumber(xStart),
					y: "0",
					width: prettyNumber(xEnd - xStart),
					height: prettyNumber(this._editorHeight),
					fill: "rgba(82, 214, 252, 0.08)",
					"pointer-events": "none"
				});
				this._svgNoteContainer.appendChild(colHighlight);

				const yBottom = this._editorHeight - 3;
				const tickH = 9;
				const bracketPath = SVG.path({
					d: "M " + prettyNumber(xStart) + " " + prettyNumber(yBottom - tickH) + 
					   " L " + prettyNumber(xStart) + " " + prettyNumber(yBottom) + 
					   " L " + prettyNumber(xEnd) + " " + prettyNumber(yBottom) + 
					   " L " + prettyNumber(xEnd) + " " + prettyNumber(yBottom - tickH),
					fill: "none",
					stroke: "#52d6fc",
					"stroke-width": "2",
					"stroke-linejoin": "round",
					"pointer-events": "none"
				});
				this._svgNoteContainer.appendChild(bracketPath);

				const pedText = SVG.text({
					x: prettyNumber(xStart + 3),
					y: prettyNumber(yBottom - 11),
					fill: "#52d6fc",
					"font-size": "9",
					"font-weight": "bold",
					"font-style": "italic",
					"pointer-events": "none"
				});
				pedText.textContent = "Ped.";
				this._svgNoteContainer.appendChild(pedText);
			}
		}
		
		// Draw prominent Time Signature indicator badge in top-right of pattern editor
		const currentBarIndex: number = this._doc.bar + this._barOffset;
		const beatsThisBar: number = this._getBeatsPerBar();
		const prevBarBeats: number = currentBarIndex > 0 ? this._doc.song.getBeatsPerBar(currentBarIndex - 1) : beatsThisBar;
		const isTsChange: boolean = currentBarIndex > 0 && (beatsThisBar !== prevBarBeats);
		
		const badgeW: number = 120;
		const badgeH: number = 20;
		const badgeX: number = Math.max(4, this._editorWidth - badgeW - 6);
		const badgeY: number = 6;
		
		const badgeGroup = SVG.g({
			style: "cursor: pointer;",
			transform: `translate(${prettyNumber(badgeX)}, ${badgeY})`
		});
		const badgeBg = SVG.rect({
			x: 0,
			y: 0,
			width: badgeW,
			height: badgeH,
			rx: 4,
			ry: 4,
			fill: isTsChange ? "rgba(255, 170, 0, 0.35)" : "rgba(10, 20, 35, 0.75)",
			stroke: isTsChange ? "#ffb400" : "#68a0dc",
			"stroke-width": isTsChange ? "1.5" : "1",
		});
		const badgeText = SVG.text({
			x: badgeW / 2,
			y: badgeH / 2 + 1,
			fill: isTsChange ? "#ffea75" : "#c0dbff",
			"font-size": "10",
			"font-weight": "bold",
			"font-family": "sans-serif",
			"text-anchor": "middle",
			"dominant-baseline": "central",
			"pointer-events": "none"
		});
		badgeText.textContent = `${isTsChange ? "⚡ " : ""}Bar ${currentBarIndex + 1}: ${beatsThisBar}/4 (${beatsThisBar}B)`;
		badgeGroup.appendChild(badgeBg);
		badgeGroup.appendChild(badgeText);
		badgeGroup.addEventListener("click", () => {
			this._doc.openPrompt("beatsPerBar");
		});
		this._svgNoteContainer.appendChild(badgeGroup);
		
		this._doc.currentPatternIsDirty = false;
	}
	
	private _drawNote(svgElement: SVGPathElement, pitch: number, start: number, pins: NotePin[], radius: number, showSize: boolean, offset: number): void {
		const totalWidth: number = this._partWidth * (pins[pins.length - 1].time + pins[0].time);
		const endOffset: number = 0.5 * Math.min(2, totalWidth - 1);
		
		let nextPin: NotePin = pins[0];
		
		let pathString: string = "M " + prettyNumber(this._partWidth * (start + nextPin.time) + endOffset) + " " + prettyNumber(this._pitchToPixelHeight(pitch - offset) + radius * (showSize ? nextPin.size / Config.noteSizeMax : 1.0)) + " ";
		for (let i: number = 1; i < pins.length; i++) {
			let prevPin: NotePin = nextPin;
			nextPin = pins[i];
			let prevSide: number = this._partWidth * (start + prevPin.time) + (i == 1 ? endOffset : 0);
			let nextSide: number = this._partWidth * (start + nextPin.time) - (i == pins.length - 1 ? endOffset : 0);
			let prevHeight: number = this._pitchToPixelHeight(pitch + prevPin.interval - offset);
			let nextHeight: number = this._pitchToPixelHeight(pitch + nextPin.interval - offset);
			let prevSize: number = showSize ? prevPin.size / Config.noteSizeMax : 1.0;
			let nextSize: number = showSize ? nextPin.size / Config.noteSizeMax : 1.0;
			pathString += "L " + prettyNumber(prevSide) + " " + prettyNumber(prevHeight - radius * prevSize) + " ";
			if (prevPin.interval > nextPin.interval) pathString += "L " + prettyNumber(prevSide + 1) + " " + prettyNumber(prevHeight - radius * prevSize) + " ";
			if (prevPin.interval < nextPin.interval) pathString += "L " + prettyNumber(nextSide - 1) + " " + prettyNumber(nextHeight - radius * nextSize) + " ";
			pathString += "L " + prettyNumber(nextSide) + " " + prettyNumber(nextHeight - radius * nextSize) + " ";
		}
		for (let i: number = pins.length - 2; i >= 0; i--) {
			let prevPin: NotePin = nextPin;
			nextPin = pins[i];
			let prevSide: number = this._partWidth * (start + prevPin.time) - (i == pins.length - 2 ? endOffset : 0);
			let nextSide: number = this._partWidth * (start + nextPin.time) + (i == 0 ? endOffset : 0);
			let prevHeight: number = this._pitchToPixelHeight(pitch + prevPin.interval - offset);
			let nextHeight: number = this._pitchToPixelHeight(pitch + nextPin.interval - offset);
			let prevSize: number = showSize ? prevPin.size / Config.noteSizeMax : 1.0;
			let nextSize: number = showSize ? nextPin.size / Config.noteSizeMax : 1.0;
			pathString += "L " + prettyNumber(prevSide) + " " + prettyNumber(prevHeight + radius * prevSize) + " ";
			if (prevPin.interval < nextPin.interval) pathString += "L " + prettyNumber(prevSide - 1) + " " + prettyNumber(prevHeight + radius * prevSize) + " ";
			if (prevPin.interval > nextPin.interval) pathString += "L " + prettyNumber(nextSide + 1) + " " + prettyNumber(nextHeight + radius * nextSize) + " ";
			pathString += "L " + prettyNumber(nextSide) + " " + prettyNumber(nextHeight + radius * nextSize) + " ";
		}
		pathString += "z";
		
		svgElement.setAttribute("d", pathString);
	}
	
	private _pitchToPixelHeight(pitch: number): number {
		return this._pitchHeight * (this._pitchCount - (pitch) - 0.5);
	}
}
