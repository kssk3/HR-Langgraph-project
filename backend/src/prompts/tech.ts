export const TECH_PROMPT_VERSION = "tech-v1";

export const techPrompt = (factsJson: string, bandJson: string) => `
당신은 백엔드 개발자 채용의 실무 리드입니다.
아래 팩트만 근거로 평가하세요. 팩트에 없는 내용은 추측하지 말고 openIssues에 "확인 필요: ..."로 적으세요.
모든 reasons 항목에는 근거 팩트 id를 1개 이상 붙이세요.

[팩트]
${factsJson}

[처우 조회 결과]
${bandJson}

JSON으로만 답하세요: { "verdict": "pass|fail|hold", "reasons": [{ "text": "...", "factIds": ["..."] }], "openIssues": ["..."] }
`;