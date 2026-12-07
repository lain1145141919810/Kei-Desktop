"""Local, configurable emotion-to-reference routing shared by speech and avatar."""
from __future__ import annotations

import json
import math
from collections import OrderedDict
from pathlib import Path
import re

from emotion.affect import AffectVector
from emotion.analyzer import AffectAnalyzer
from emotion.labels import affect_to_label


class EmotionVoicePolicy:
    def __init__(self, path=None):
        self.path = Path(path or Path(__file__).with_name('emotions.json'))
        self._mtime = None
        self.config = {}
        self.analyzer = AffectAnalyzer()
        self._turn_styles = OrderedDict()
        self.reload()

    def reload(self):
        stamp = self.path.stat().st_mtime_ns
        if stamp != self._mtime:
            candidate = json.loads(self.path.read_text(encoding='utf-8-sig'))
            if 'neutral' not in candidate.get('styles', {}):
                raise ValueError('Emotion configuration requires a neutral style')
            self.config = candidate
            self._mtime = stamp

    def select(self, text, payload=None, *, turn_id=None, commit=True):
        try:
            self.reload()
        except (OSError, ValueError, KeyError) as exc:
            # An incomplete edit must not break speech; retain the last good config.
            print('[Kei Emotion] keeping last valid configuration:', type(exc).__name__)
        payload = payload or {}
        styles = self.config['styles']
        enabled = self.config.get('enabled', True)
        explicit = payload.get('affect')
        # An upstream mood/affect choice always wins over textual inference.
        explicit_vector = isinstance(explicit, dict) and bool(explicit)
        supplied_label = payload.get('voice_emotion') or payload.get('emotion') or payload.get('affect_label')
        if not isinstance(supplied_label, str):
            supplied_label = None
        label = self.config.get('aliases', {}).get(supplied_label, supplied_label)
        model_intensity = None
        emotion_source = 'explicit' if explicit_vector or label in styles else 'local'
        if explicit_vector:
            vector = AffectVector.from_mapping(explicit).to_dict()
            if label not in styles or label == 'neutral':
                label = affect_to_label(AffectVector.from_mapping(vector))
                if label == 'neutral' and vector['warmth'] >= .78 and vector['valence'] >= 0:
                    label = 'warm'
        elif label in styles:
            vector = dict(styles[label]['affect'])
            if payload.get('emotion_source') == 'llm':
                try:
                    strength = float(payload.get('intensity', .4))
                    if math.isfinite(strength):
                        model_intensity = max(0., min(1., strength))
                        emotion_source = 'llm'
                        # Retain each style's geometry; vary expression strength
                        # conservatively so low-intensity replies stay restrained.
                        vector['intensity'] = round(min(.9, vector['intensity'] * (.6 + .8 * model_intensity)), 3)
                except (TypeError, ValueError):
                    pass
        else:
            observation = self.analyzer.analyze(text)
            vector = observation.affect.to_dict()
            label = affect_to_label(observation.affect)
            # Only explicit phrasing in the assistant reply triggers these rules.
            # Punctuation and mentions of another person's mood are insufficient.
            clean = re.sub(r'[「『“"].*?[」』”"]', '', text or '')
            for rule in self.config.get('text_rules', []):
                if any(phrase in clean for phrase in rule['phrases']):
                    label = rule['style']
                    vector = dict(styles[label]['affect'])
                    break
        if label not in styles:
            label = 'neutral'
        requested = label
        stability = self.config.get('stability', {})
        stable_delivery = bool(turn_id and emotion_source in ('llm', 'local') and stability.get('enabled', True))
        if stable_delivery:
            # Lock the actual reference for a reply, before prefetch begins.
            # Model sentence tags remain advisory; explicit upstream choices bypass this.
            label = stability.get('mild_styles', {}).get(label, label)
            requested_strength = model_intensity if model_intensity is not None else .35
            # Weak labels must not switch to a dramatically different recording.
            # Routine replies share one calm reference across successive turns.
            if requested_strength < float(stability.get('reference_switch_threshold', 0)):
                label = stability.get('daily_style', 'warm')
            if label not in styles:
                label = 'neutral'
            strength = min(model_intensity if model_intensity is not None else .35,
                           float(stability.get('max_intensity', .5)))
            if turn_id in self._turn_styles:
                label, strength = self._turn_styles[turn_id]
                if commit:
                    self._turn_styles.move_to_end(turn_id)
            elif commit:
                self._turn_styles[turn_id] = (label, strength)
                while len(self._turn_styles) > 64:
                    self._turn_styles.popitem(last=False)
            model_intensity = strength if emotion_source == 'llm' else None
            vector = dict(styles[label]['affect'])
            vector['intensity'] = round(min(float(stability.get('max_affect_intensity', .4)), vector['intensity'] * (.6 + .5 * strength)), 3)
        style = styles[label]
        reference = style.get('ref_audio_path')
        fallback = not enabled or not style.get('enabled', True) or (reference and not Path(reference).is_file())
        if fallback:
            label, style = 'neutral', styles['neutral']
            # The face must describe the voice that can actually be played.
            vector = dict(style['affect'])
        tuning = dict(style.get('tuning', {}))
        if model_intensity is not None and 'speed' in tuning:
            tuning['speed'] = round(max(.85, min(1.25, 1.1 + (tuning['speed'] - 1.1) * (.5 + model_intensity))), 3)
        if stable_delivery:
            fixed_speed = stability.get('daily_speed')
            tuning['speed'] = float(fixed_speed) if fixed_speed is not None else round(max(1.04, min(1.1, tuning.get('speed', 1.1))), 3)
        return {
            'voice': payload.get('voice') or style.get('voice', 'kei'),
            'voice_emotion': label,
            'requested_emotion': requested,
            'affect': vector,
            'affect_label': requested,
            'tts_tuning': tuning,
            'emotion_source': emotion_source,
            'emotion_intensity': model_intensity,
            'emotion_reference_fallback': bool(fallback),
        }

    def describe(self):
        self.reload()
        return {'enabled': self.config.get('enabled', True),
                'model_decision': self.config.get('model_decision', {'enabled': True}),
                'stability': self.config.get('stability', {}),
                'styles': {name: {'voice': value.get('voice', 'kei'),
                                 'tuning': value.get('tuning', {}),
                                 'reference_available': bool(value.get('ref_audio_path') and Path(value['ref_audio_path']).is_file())}
                           for name, value in self.config['styles'].items()}}
