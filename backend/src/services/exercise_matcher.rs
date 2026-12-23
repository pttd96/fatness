//! Strict catalog matching and validation for LLM-generated weekly plan drafts.
//!
//! Ensures every exercise in an AI draft resolves to an authoritative row in
//! `public.exercises`, enforces strength/cardio modality hygiene, dissolves
//! singleton supersets, clamps numeric ranges, and drops hallucinated/injected items.

use std::collections::{BTreeMap, HashMap};

use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::models::{
    ai::{AiPlanDraft, AiPlanDraftDay, AiPlanDraftExercise},
    exercise::Exercise,
    saved_plan::{
        MAX_SAVED_PLAN_DESCRIPTION_LEN, MAX_SAVED_PLAN_EXERCISES, MAX_SAVED_PLAN_NAME_LEN,
    },
};

const VALID_SPLIT_TYPES: &[&str] = &[
    "push_pull_legs",
    "upper_lower",
    "bro_split",
    "full_body",
    "custom",
];

const MAX_DAY_LABEL_LEN: usize = 80;
const MAX_COACHING_NOTES_LEN: usize = 300;
const MAX_TARGET_REPS_LEN: usize = 32;
const MAX_TARGET_INTENSITY_LEN: usize = 80;
const MAX_SUPERSET_GROUP_LEN: usize = 40;
const MAX_REST_SECONDS: i32 = 600;
const MAX_TARGET_SETS: i32 = 20;
const MAX_TARGET_WEIGHT_KG: f32 = 1000.0;
const MAX_TARGET_DURATION_MIN: i32 = 300;
const MAX_TARGET_DISTANCE_KM: f32 = 200.0;

#[derive(Debug, Deserialize)]
struct RawAiPlanDraft {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    split_type: Option<String>,
    #[serde(default)]
    days: Vec<RawAiPlanDraftDay>,
}

#[derive(Debug, Deserialize)]
struct RawAiPlanDraftDay {
    day_index: i32,
    #[serde(default)]
    day_label: Option<String>,
    #[serde(default)]
    exercises: Vec<RawAiPlanDraftExercise>,
}

#[derive(Debug, Deserialize)]
struct RawAiPlanDraftExercise {
    #[serde(default)]
    exercise_id: Option<String>,
    #[serde(default)]
    exercise_name: Option<String>,
    #[serde(default)]
    target_sets: Option<i32>,
    #[serde(default)]
    target_reps: Option<Value>,
    #[serde(default)]
    target_weight_kg: Option<f32>,
    #[serde(default)]
    target_duration_minutes: Option<i32>,
    #[serde(default)]
    target_distance_km: Option<f32>,
    #[serde(default)]
    target_intensity: Option<String>,
    #[serde(default)]
    coaching_notes: Option<String>,
    #[serde(default)]
    superset_group: Option<String>,
    #[serde(default)]
    rest_seconds: Option<i32>,
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    let trimmed = input.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        trimmed.chars().take(max_chars).collect()
    }
}

fn clean_opt_string(input: Option<&str>, max_chars: usize) -> Option<String> {
    input
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| truncate_chars(s, max_chars))
}

fn parse_reps_value(val: Option<&Value>) -> Option<String> {
    match val? {
        Value::String(s) => clean_opt_string(Some(s), MAX_TARGET_REPS_LEN),
        Value::Number(n) => Some(truncate_chars(&n.to_string(), MAX_TARGET_REPS_LEN)),
        _ => None,
    }
}

fn normalize_exercise_name(raw: &str) -> String {
    // Strip parenthetical qualifiers and keep lowercase ASCII alphanumerics only
    let mut no_parens = String::with_capacity(raw.len());
    let mut depth = 0usize;
    for ch in raw.chars() {
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            _ if depth == 0 => no_parens.push(ch),
            _ => {}
        }
    }
    no_parens
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn strip_code_fences(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest
            .split_once('\n')
            .map(|(_, body)| body)
            .unwrap_or(rest);
        after_lang
            .trim()
            .strip_suffix("```")
            .unwrap_or(after_lang)
            .trim()
    } else {
        trimmed
    }
}

fn resolve_catalog_exercise<'a>(
    raw: &RawAiPlanDraftExercise,
    by_id: &HashMap<Uuid, &'a Exercise>,
    by_exact_lower: &HashMap<String, &'a Exercise>,
    by_normalized: &HashMap<String, &'a Exercise>,
) -> Option<&'a Exercise> {
    if let Some(raw_id) = raw.exercise_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(uuid) = Uuid::parse_str(raw_id) {
            if let Some(found) = by_id.get(&uuid) {
                return Some(*found);
            }
        }
    }

    if let Some(name) = raw.exercise_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(found) = by_exact_lower.get(&name.to_ascii_lowercase()) {
            return Some(*found);
        }
        let norm = normalize_exercise_name(name);
        if !norm.is_empty() {
            if let Some(found) = by_normalized.get(&norm) {
                return Some(*found);
            }
        }
    }

    None
}

/// Parses raw `<plan_json>` output from the LLM and strictly validates & enriches
/// every exercise against the authoritative `public.exercises` catalog.
pub fn validate_and_enrich_draft(
    raw_json: &str,
    catalog: &[Exercise],
) -> Result<AiPlanDraft, String> {
    if catalog.is_empty() {
        return Err("Exercise catalog is empty; cannot validate AI plan draft".to_string());
    }

    let cleaned = strip_code_fences(raw_json);
    let parsed: RawAiPlanDraft = serde_json::from_str(cleaned)
        .map_err(|e| format!("Failed to parse AI plan draft JSON: {}", e))?;

    let mut by_id: HashMap<Uuid, &Exercise> = HashMap::with_capacity(catalog.len());
    let mut by_exact_lower: HashMap<String, &Exercise> = HashMap::with_capacity(catalog.len());
    let mut by_normalized: HashMap<String, &Exercise> = HashMap::with_capacity(catalog.len());

    for ex in catalog {
        by_id.insert(ex.id, ex);
        by_exact_lower
            .entry(ex.name.trim().to_ascii_lowercase())
            .or_insert(ex);
        let norm = normalize_exercise_name(&ex.name);
        if !norm.is_empty() {
            by_normalized.entry(norm).or_insert(ex);
        }
    }

    let split_type = parsed
        .split_type
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| VALID_SPLIT_TYPES.contains(&s.as_str()))
        .unwrap_or_else(|| "custom".to_string());

    let name = clean_opt_string(parsed.name.as_deref(), MAX_SAVED_PLAN_NAME_LEN)
        .unwrap_or_else(|| "AI Weekly Plan".to_string());
    let description = clean_opt_string(parsed.description.as_deref(), MAX_SAVED_PLAN_DESCRIPTION_LEN);

    let mut warnings: Vec<String> = Vec::new();
    let mut days_map: BTreeMap<i32, (String, Vec<AiPlanDraftExercise>)> = BTreeMap::new();
    let mut total_exercises = 0usize;
    let mut truncated_total = false;

    for raw_day in parsed.days {
        if !(1..=7).contains(&raw_day.day_index) {
            warnings.push(format!(
                "Skipped invalid day_index {} (must be between 1 and 7).",
                raw_day.day_index
            ));
            continue;
        }

        let day_label = clean_opt_string(raw_day.day_label.as_deref(), MAX_DAY_LABEL_LEN)
            .unwrap_or_else(|| format!("Day {}", raw_day.day_index));

        let entry = days_map
            .entry(raw_day.day_index)
            .or_insert_with(|| (day_label.clone(), Vec::new()));

        for raw_ex in raw_day.exercises {
            if total_exercises >= MAX_SAVED_PLAN_EXERCISES {
                truncated_total = true;
                break;
            }

            let Some(catalog_ex) =
                resolve_catalog_exercise(&raw_ex, &by_id, &by_exact_lower, &by_normalized)
            else {
                let label = raw_ex
                    .exercise_name
                    .as_deref()
                    .or(raw_ex.exercise_id.as_deref())
                    .map(|s| truncate_chars(s, 60))
                    .unwrap_or_else(|| "unknown exercise".to_string());
                warnings.push(format!(
                    "Removed '{}' because it is not in the app's exercise catalog.",
                    label
                ));
                continue;
            };

            let is_cardio = catalog_ex.exercise_type.eq_ignore_ascii_case("cardio");

            let (
                target_sets,
                target_reps,
                target_weight_kg,
                target_duration_minutes,
                target_distance_km,
                target_intensity,
            ) = if is_cardio {
                let dur = raw_ex
                    .target_duration_minutes
                    .map(|d| d.clamp(1, MAX_TARGET_DURATION_MIN))
                    .or(Some(20));
                let dist = raw_ex
                    .target_distance_km
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .map(|v| v.min(MAX_TARGET_DISTANCE_KM));
                let intensity =
                    clean_opt_string(raw_ex.target_intensity.as_deref(), MAX_TARGET_INTENSITY_LEN);
                (None, None, None, dur, dist, intensity)
            } else {
                let sets = Some(raw_ex.target_sets.unwrap_or(3).clamp(1, MAX_TARGET_SETS));
                let reps = parse_reps_value(raw_ex.target_reps.as_ref())
                    .unwrap_or_else(|| "8-10".to_string());
                let weight = raw_ex
                    .target_weight_kg
                    .filter(|v| v.is_finite() && *v >= 0.0)
                    .map(|v| v.min(MAX_TARGET_WEIGHT_KG))
                    .or(Some(0.0));
                (sets, Some(reps), weight, None, None, None)
            };

            let rest_seconds = raw_ex
                .rest_seconds
                .map(|s| s.clamp(0, MAX_REST_SECONDS));
            let superset_group =
                clean_opt_string(raw_ex.superset_group.as_deref(), MAX_SUPERSET_GROUP_LEN);
            let coaching_notes =
                clean_opt_string(raw_ex.coaching_notes.as_deref(), MAX_COACHING_NOTES_LEN);

            entry.1.push(AiPlanDraftExercise {
                exercise_id: catalog_ex.id,
                exercise_name: catalog_ex.name.clone(),
                exercise_type: catalog_ex.exercise_type.clone(),
                muscle_group: catalog_ex.muscle_group.clone(),
                youtube_url: catalog_ex.youtube_url.clone(),
                exercise_order: (entry.1.len() + 1) as i32,
                target_sets,
                target_reps,
                target_weight_kg,
                target_duration_minutes,
                target_distance_km,
                target_intensity,
                coaching_notes,
                superset_group,
                rest_seconds,
            });
            total_exercises += 1;
        }
    }

    if truncated_total {
        warnings.push(format!(
            "Plan exceeded the maximum of {} exercises and was truncated.",
            MAX_SAVED_PLAN_EXERCISES
        ));
    }

    let mut days: Vec<AiPlanDraftDay> = Vec::new();
    for (day_index, (day_label, mut exercises)) in days_map {
        if exercises.is_empty() {
            continue;
        }

        // Dissolve singleton superset groups (< 2 exercises in the same day)
        let mut group_counts: HashMap<String, usize> = HashMap::new();
        for ex in &exercises {
            if let Some(ref group) = ex.superset_group {
                *group_counts.entry(group.clone()).or_insert(0) += 1;
            }
        }
        for (idx, ex) in exercises.iter_mut().enumerate() {
            ex.exercise_order = (idx + 1) as i32;
            if let Some(ref group) = ex.superset_group {
                if group_counts.get(group).copied().unwrap_or(0) < 2 {
                    ex.superset_group = None;
                }
            }
        }

        days.push(AiPlanDraftDay {
            day_index,
            day_label,
            exercises,
        });
    }

    if days.is_empty() {
        return Err("AI plan draft contained no valid exercises from the app catalog".to_string());
    }

    Ok(AiPlanDraft {
        name,
        description,
        split_type,
        days,
        validation_warnings: warnings,
    })
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use serde_json::json;
    use uuid::Uuid;

    use super::validate_and_enrich_draft;
    use crate::models::exercise::Exercise;

    fn sample_catalog() -> (Uuid, Uuid, Uuid, Vec<Exercise>) {
        let bench_id = Uuid::new_v4();
        let curl_id = Uuid::new_v4();
        let run_id = Uuid::new_v4();
        let catalog = vec![
            Exercise {
                id: bench_id,
                name: "Bench Press".to_string(),
                exercise_type: "strength".to_string(),
                muscle_group: Some("chest".to_string()),
                description: None,
                notes: None,
                youtube_url: Some("https://youtu.be/abc12345678".to_string()),
                metadata: json!({}),
                created_at: Utc::now(),
            },
            Exercise {
                id: curl_id,
                name: "Barbell Curl".to_string(),
                exercise_type: "strength".to_string(),
                muscle_group: Some("arms".to_string()),
                description: None,
                notes: None,
                youtube_url: None,
                metadata: json!({}),
                created_at: Utc::now(),
            },
            Exercise {
                id: run_id,
                name: "Treadmill Run".to_string(),
                exercise_type: "cardio".to_string(),
                muscle_group: None,
                description: None,
                notes: None,
                youtube_url: None,
                metadata: json!({}),
                created_at: Utc::now(),
            },
        ];
        (bench_id, curl_id, run_id, catalog)
    }

    #[test]
    fn validates_strength_cardio_supersets_and_strips_injected_items() {
        let (bench_id, curl_id, run_id, catalog) = sample_catalog();
        let fake_id = Uuid::new_v4();

        let raw = format!(
            r#"```json
            {{
              "name": "4-Day Upper/Lower",
              "description": "Balanced hypertrophy split",
              "split_type": "upper_lower",
              "days": [
                {{
                  "day_index": 1,
                  "day_label": "Upper A",
                  "exercises": [
                    {{
                      "exercise_id": "{bench_id}",
                      "exercise_name": "HACKED NAME",
                      "target_sets": 4,
                      "target_reps": "8-10",
                      "target_weight_kg": 70,
                      "target_duration_minutes": 99,
                      "superset_group": "SS_A",
                      "rest_seconds": 90,
                      "coaching_notes": "Control eccentric"
                    }},
                    {{
                      "exercise_id": "invalid-uuid",
                      "exercise_name": "Barbell Curl",
                      "target_sets": 3,
                      "target_reps": 12,
                      "target_weight_kg": 25,
                      "superset_group": "SS_A",
                      "rest_seconds": 60
                    }},
                    {{
                      "exercise_id": "{fake_id}",
                      "exercise_name": "Dragon Flag (Invented)",
                      "target_sets": 3,
                      "target_reps": "10"
                    }},
                    {{
                      "exercise_id": "{run_id}",
                      "target_sets": 5,
                      "target_reps": "10",
                      "target_duration_minutes": 25,
                      "target_distance_km": 4.2,
                      "target_intensity": "Zone 2",
                      "superset_group": "SOLO_SUPERSET"
                    }}
                  ]
                }}
              ]
            }}
            ```"#
        );

        let draft = validate_and_enrich_draft(&raw, &catalog).unwrap();
        assert_eq!(draft.name, "4-Day Upper/Lower");
        assert_eq!(draft.split_type, "upper_lower");
        assert_eq!(draft.days.len(), 1);
        assert_eq!(draft.days[0].exercises.len(), 3);

        // Authoritative catalog metadata overrides LLM text; cardio fields stripped on strength
        let ex0 = &draft.days[0].exercises[0];
        assert_eq!(ex0.exercise_id, bench_id);
        assert_eq!(ex0.exercise_name, "Bench Press");
        assert_eq!(ex0.target_duration_minutes, None);
        assert_eq!(ex0.superset_group.as_deref(), Some("SS_A"));

        // Strict catalog name fallback resolves Barbell Curl and coerces numeric reps
        let ex1 = &draft.days[0].exercises[1];
        assert_eq!(ex1.exercise_id, curl_id);
        assert_eq!(ex1.target_reps.as_deref(), Some("12"));
        assert_eq!(ex1.superset_group.as_deref(), Some("SS_A"));

        // Cardio strips strength targets and dissolves singleton superset
        let ex2 = &draft.days[0].exercises[2];
        assert_eq!(ex2.exercise_id, run_id);
        assert_eq!(ex2.exercise_type, "cardio");
        assert_eq!(ex2.target_sets, None);
        assert_eq!(ex2.target_reps, None);
        assert_eq!(ex2.target_duration_minutes, Some(25));
        assert_eq!(ex2.target_distance_km, Some(4.2));
        assert_eq!(ex2.superset_group, None);

        // Hallucinated exercise dropped with warning
        assert_eq!(draft.validation_warnings.len(), 1);
        assert!(draft.validation_warnings[0].contains("Dragon Flag"));
    }

    #[test]
    fn rejects_draft_when_no_exercises_match_catalog() {
        let (_, _, _, catalog) = sample_catalog();
        let raw = r#"{
            "name": "Fake Plan",
            "split_type": "custom",
            "days": [{
                "day_index": 1,
                "day_label": "Day 1",
                "exercises": [{ "exercise_name": "Totally Made Up Move", "target_sets": 3 }]
            }]
        }"#;
        assert!(validate_and_enrich_draft(raw, &catalog).is_err());
    }
}
