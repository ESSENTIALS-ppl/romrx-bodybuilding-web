import config from '../data/readiness-tip-topics.json'
import { suggestionDisplayText, type ReadinessTopic, type SuggestionEntry } from './unifiedReadiness'

export function suggestionTopic(entry: SuggestionEntry): ReadinessTopic {
  if (entry.topic && Object.prototype.hasOwnProperty.call(config.icons, entry.topic)) return entry.topic
  const tags: Record<string, string> = config.sourceTags
  if (entry.sourceTag && Object.prototype.hasOwnProperty.call(tags, entry.sourceTag)) {
    return tags[entry.sourceTag] as ReadinessTopic
  }
  if (config.textRuleDrivers.includes(entry.driver)) {
    const text = suggestionDisplayText(entry)
    for (const rule of config.textRules) {
      if (rule.patterns.some((pattern) => new RegExp(pattern, 'i').test(text))) {
        return rule.topic as ReadinessTopic
      }
    }
  }
  return config.drivers[entry.driver] as ReadinessTopic
}
