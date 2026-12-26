import { textResolution } from '../../hidpi';
import { UI_FONT } from '../../ui_font';
import type Phaser from 'phaser';
import type { Car } from '../../types/car';
import { COMPOUNDS, type Compound } from '../../constants';
import { editableSetup, nudgeFuel, nudgeWing } from '../../systems/setup_edit';
import { formatStint } from '../../../ui/hud';
import type { StintEstimate } from '../../systems/strategy';
import { makeButton } from './make_button';
import { pinToScreen } from './pin_to_screen';

export type PitStints = Record<Compound, StintEstimate>;

/** Buttons the e2e specs press with the real mouse (`window.__srp.uiButtonPos`). */
export type PitModalButton =
  | 'wing-minus'
  | 'wing-plus'
  | 'fuel-minus'
  | 'fuel-plus'
  | 'compound-hard'
  | 'compound-medium'
  | 'compound-soft'
  | 'suggest'
  | 'confirm';

interface PitModalTexts {
  wing: Phaser.GameObjects.Text;
  fuel: Phaser.GameObjects.Text;
  fuelNote: Phaser.GameObjects.Text;
  stints: Record<Compound, Phaser.GameObjects.Text>;
}

interface PitModalOpenOptions {
  setup: Car['setup'];
  bodyLines: string[];
  /** Estimated stint on fresh tires and fuel for each compound at the setup being edited. */
  stints: (setup: Car['setup']) => PitStints;
  /** The cycle budget the setup being edited buys. */
  pace: (setup: Car['setup']) => number;
  /** The line under the fuel row: what the load being edited buys. */
  fuelNote: (setup: Car['setup']) => string;
  /** The setup the bots would pick, for the Suggested button. */
  suggest: () => Car['setup'];
  onConfirm: (setup: Car['setup']) => void;
  onCancel: () => void;
}

// Rows of the panel, top to bottom (the panel starts at PIT_PANEL.y).
const ROW = {
  compound: 336,
  wing: 362,
  fuel: 390,
  fuelNote: 420,
  stintTitle: 446,
  stint: 464,
  stintStep: 18,
  buttons: 526
};

/** The panel, in the modal's own coordinates; the scene centres and scales the modal from it. */
export const PIT_PANEL = { x: 320, y: 200, width: 460, height: 363 };

const CHOSEN = '#ffe066';
const BUTTON = '#c7d1db';

export class PitModal {
  private readonly scene: Phaser.Scene;
  private readonly modal: Phaser.GameObjects.Container;
  private readonly modalBody: Phaser.GameObjects.Text;
  private readonly modalConfirm: Phaser.GameObjects.Text;
  private readonly modalCancel: Phaser.GameObjects.Text;
  private readonly suggestButton: Phaser.GameObjects.Text;
  private readonly compoundButtons: Record<Compound, Phaser.GameObjects.Text>;
  private readonly wingButtons: { minus: Phaser.GameObjects.Text; plus: Phaser.GameObjects.Text };
  private readonly fuelButtons: { minus: Phaser.GameObjects.Text; plus: Phaser.GameObjects.Text };
  private modalSetup: Car['setup'] | null = null;
  private stints: PitModalOpenOptions['stints'] | null = null;
  private pace: PitModalOpenOptions['pace'] | null = null;
  private fuelNote: PitModalOpenOptions['fuelNote'] | null = null;
  private readonly modalValueTexts: PitModalTexts;
  private active = false;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;

    const { x, y, width, height } = PIT_PANEL;
    const panel = this.scene.add.graphics();
    panel.fillStyle(0x0f141b, 0.98);
    panel.fillRoundedRect(x, y, width, height, 10);
    panel.lineStyle(1, 0x2a3642, 1);
    panel.strokeRoundedRect(x, y, width, height, 10);

    const text = (x: number, y: number, size = '13px', color = '#9fb0bf') =>
      this.scene.add.text(x, y, '', {
        fontFamily: UI_FONT,
        resolution: textResolution(),
        fontSize: size,
        color
      });
    const label = (x: number, y: number, content: string) => text(x, y).setText(content);

    const modalTitle = text(350, 220, '18px', '#e6edf3').setText('Pit stop');
    this.modalBody = text(350, 255, '13px', '#c7d1db').setLineSpacing(4).setWordWrapWidth(400);

    const labelX = 350;
    const valueX = 470;
    const controlX = 620;

    const compoundLabel = label(labelX, ROW.compound, 'Compound');
    const compoundButton = (compound: Compound, x: number, caption: string) => {
      const button = this.createModalButton(x, ROW.compound - 6, caption).setScale(0.85);
      button.on('pointerdown', () => {
        if (!this.modalSetup) return;
        this.modalSetup.compound = compound;
        this.refreshModalValues();
      });
      // makeButton recolours on hover; the chosen one keeps its colour
      button.on('pointerover', () => this.refreshModalValues());
      button.on('pointerout', () => this.refreshModalValues());
      return button;
    };
    this.compoundButtons = {
      hard: compoundButton('hard', valueX, 'Hard'),
      medium: compoundButton('medium', valueX + 62, 'Med'),
      soft: compoundButton('soft', valueX + 112, 'Soft')
    };

    const wingLabel = label(labelX, ROW.wing + 4, 'Wing');
    const wingValue = text(valueX, ROW.wing + 4, '13px', '#e6edf3');
    const wingMinus = this.createModalButton(controlX, ROW.wing, '-').setScale(0.85);
    const wingPlus = this.createModalButton(controlX + 40, ROW.wing, '+').setScale(0.85);
    wingMinus.on('pointerdown', () => this.adjustWing(-1));
    wingPlus.on('pointerdown', () => this.adjustWing(1));
    this.wingButtons = { minus: wingMinus, plus: wingPlus };

    const fuelLabel = label(labelX, ROW.fuel + 4, 'Fuel load');
    const fuelValue = text(valueX, ROW.fuel + 4, '13px', '#e6edf3');
    const fuelMinus = this.createModalButton(controlX, ROW.fuel, '-').setScale(0.85);
    const fuelPlus = this.createModalButton(controlX + 40, ROW.fuel, '+').setScale(0.85);
    fuelMinus.on('pointerdown', () => this.adjustFuel(-1));
    fuelPlus.on('pointerdown', () => this.adjustFuel(1));
    this.fuelButtons = { minus: fuelMinus, plus: fuelPlus };
    const fuelNote = text(labelX, ROW.fuelNote, '11px').setWordWrapWidth(410);

    const stintTitle = label(labelX, ROW.stintTitle, 'Stint on fresh tires and fuel');
    const stintText = (compound: Compound) => {
      const line = ROW.stint + COMPOUNDS.indexOf(compound) * ROW.stintStep;
      return text(labelX, line, '13px', '#e6edf3');
    };
    const stints = {
      hard: stintText('hard'),
      medium: stintText('medium'),
      soft: stintText('soft')
    };

    this.modalValueTexts = { wing: wingValue, fuel: fuelValue, fuelNote, stints };

    this.modalConfirm = this.createModalButton(340, ROW.buttons, 'Confirm');
    this.suggestButton = this.createModalButton(470, ROW.buttons, 'Suggested');
    this.modalCancel = this.createModalButton(650, ROW.buttons, 'Cancel');
    this.suggestButton.on('pointerdown', () => {
      const suggested = this.suggest?.();
      if (!suggested || !this.modalSetup) return;
      this.modalSetup = editableSetup(suggested);
      this.refreshModalValues();
    });

    this.modal = this.scene.add.container(0, 0, [
      panel,
      modalTitle,
      this.modalBody,
      compoundLabel,
      ...COMPOUNDS.map((c) => this.compoundButtons[c]),
      wingLabel,
      wingValue,
      wingMinus,
      wingPlus,
      fuelLabel,
      fuelValue,
      fuelMinus,
      fuelPlus,
      fuelNote,
      stintTitle,
      stints.hard,
      stints.medium,
      stints.soft,
      this.modalConfirm,
      this.suggestButton,
      this.modalCancel
    ]);
    this.modal.setDepth(100);
    this.modal.setVisible(false);
  }

  private suggest: PitModalOpenOptions['suggest'] | undefined;

  isActive() {
    return this.active;
  }

  /** The buttons an e2e test presses with the real mouse (see `window.__srp.uiButtonPos`). */
  button(name: PitModalButton): Phaser.GameObjects.Text {
    switch (name) {
      case 'confirm':
        return this.modalConfirm;
      case 'suggest':
        return this.suggestButton;
      case 'wing-minus':
        return this.wingButtons.minus;
      case 'wing-plus':
        return this.wingButtons.plus;
      case 'fuel-minus':
        return this.fuelButtons.minus;
      case 'fuel-plus':
        return this.fuelButtons.plus;
      case 'compound-hard':
        return this.compoundButtons.hard;
      case 'compound-medium':
        return this.compoundButtons.medium;
      case 'compound-soft':
        return this.compoundButtons.soft;
      default:
        return name satisfies never;
    }
  }

  open(options: PitModalOpenOptions) {
    this.suggest = options.suggest;
    this.modalSetup = editableSetup(options.setup);
    this.stints = options.stints;
    this.pace = options.pace;
    this.fuelNote = options.fuelNote;
    this.modalBody.setText(options.bodyLines.join('\n'));
    this.refreshModalValues();
    this.modal.setVisible(true);
    this.active = true;

    this.modalConfirm.removeAllListeners('pointerdown');
    this.modalCancel.removeAllListeners('pointerdown');

    this.modalConfirm.once('pointerdown', () => {
      if (!this.modalSetup) return;
      options.onConfirm(this.modalSetup);
    });

    this.modalCancel.once('pointerdown', () => {
      options.onCancel();
    });
  }

  close() {
    this.modalSetup = null;
    this.modal.setVisible(false);
    this.active = false;
  }

  getContainer() {
    return this.modal;
  }

  setFixed() {
    pinToScreen(this.modal);
    for (const child of this.modal.list) pinToScreen(child);
  }

  private createModalButton(x: number, y: number, label: string): Phaser.GameObjects.Text {
    return makeButton(this.scene, label, { fontSize: '14px' }).setPosition(x, y);
  }

  private refreshModalValues() {
    if (!this.modalSetup) return;
    const setup = this.modalSetup;
    for (const compound of COMPOUNDS) {
      this.compoundButtons[compound].setStyle({
        backgroundColor: setup.compound === compound ? CHOSEN : BUTTON
      });
    }
    // The cycle budget is what the wing and the compound buy in pace; the wear shows in the stint lines below.
    this.modalValueTexts.wing.setText(`${setup.wing}  (pace ${this.pace?.(setup) ?? ''})`);
    this.modalValueTexts.fuel.setText(`${setup.fuelLoad ?? 100}%`);
    this.modalValueTexts.fuelNote.setText(this.fuelNote?.(setup) ?? '');
    if (!this.stints) return;
    const stints = this.stints(setup);
    for (const compound of COMPOUNDS) {
      const chosen = setup.compound === compound;
      const text = this.modalValueTexts.stints[compound];
      text.setText(`${chosen ? '>' : ' '} ${compound.padEnd(6)} ${formatStint(stints[compound])}`);
      text.setColor(chosen ? '#ffe066' : '#9fb0bf');
    }
  }

  private adjustWing(delta: number) {
    if (!this.modalSetup) return;
    nudgeWing(this.modalSetup, delta);
    this.refreshModalValues();
  }

  private adjustFuel(direction: -1 | 1) {
    if (!this.modalSetup) return;
    nudgeFuel(this.modalSetup, direction);
    this.refreshModalValues();
  }
}
