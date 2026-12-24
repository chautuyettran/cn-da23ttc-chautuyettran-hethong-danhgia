function activeQuestionFilter(department) {
  const departments = [{ department: '' }];
  const selectedDepartment = typeof department === 'string' ? department.trim() : '';
  if (selectedDepartment) departments.push({ department: selectedDepartment });
  return { is_active: true, $or: departments };
}

module.exports = { activeQuestionFilter };
