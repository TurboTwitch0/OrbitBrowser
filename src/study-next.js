// Pick one real next step for the Study space from saved progress, plans,
// notes and highlights. It never invents activity.
export function nextStudyStep({ progress = {}, reviews = {}, todayPlans = [], notes = 0, highlights = 0 } = {}) {
  const dueNow = Array.isArray(reviews.dueNow) ? reviews.dueNow : [];
  if (dueNow.length) {
    const subjects = [...new Set(dueNow.map(item => item.subject).filter(Boolean))];
    return {
      tone: 'due',
      title: 'Clear ' + dueNow.length + ' due ' + (dueNow.length === 1 ? 'review' : 'reviews'),
      detail: (subjects.length ? 'In ' + subjects.slice(0, 2).join(' and ') + ' · ' : '') + 'about ' + dueNow.length + ' min',
      question: 'Review my due questions', workflow: 'study', action: 'Start review',
    };
  }
  const weak = Array.isArray(progress.weak) ? progress.weak.length : 0;
  if (weak) {
    return {
      tone: 'weak',
      title: 'Retry ' + weak + ' missed ' + (weak === 1 ? 'question' : 'questions'),
      detail: 'From your last quizzes on this device',
      question: 'Review my missed questions', workflow: 'study', action: 'Retry missed',
    };
  }
  const openPlans = todayPlans.filter(plan => plan && plan.done !== true);
  if (openPlans.length) {
    const first = openPlans[0];
    return {
      tone: 'plan',
      title: 'Follow today’s plan',
      detail: openPlans.length + (openPlans.length === 1 ? ' session' : ' sessions') + ' left · ' + first.task + (first.time ? ' at ' + first.time : ''),
      question: 'How should I study today?', workflow: 'study', action: 'Open plan',
    };
  }
  if (notes > 0) {
    return {
      tone: 'notes',
      title: 'Quiz yourself on your notes',
      detail: notes + (notes === 1 ? ' saved note' : ' saved notes') + ' can become fill-in-the-blank practice',
      question: 'Quiz me on my notes', workflow: 'study', action: 'Start quiz',
    };
  }
  if (highlights > 0) {
    return {
      tone: 'highlights',
      title: 'Turn your highlights into a quiz',
      detail: highlights + (highlights === 1 ? ' saved highlight' : ' saved highlights') + ' from Reader View',
      question: 'Quiz me on my highlights', workflow: 'study', action: 'Start quiz',
    };
  }
  return {
    tone: 'empty',
    title: 'Plan your next study session',
    detail: 'Add a plan in the planner or ask for a quiz to start tracking',
    question: 'What should I study today?', workflow: 'study', action: 'Ask coach',
  };
}
