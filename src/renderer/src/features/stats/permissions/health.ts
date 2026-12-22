// Only pair data types that have both Health Connect read and write permissions.
const health = {
  ALCOHOL_CONSUMPTION: '饮酒量',
  MENSTRUAL_CYCLE_PHASE: '月经周期阶段',
  ACTIVITY_INTENSITY: '活动强度',
  BASAL_BODY_TEMPERATURE: '基础体温',
  BASAL_METABOLIC_RATE: '基础代谢率',
  BODY_WATER_MASS: '体内水分质量',
  BONE_MASS: '骨量',
  CERVICAL_MUCUS: '宫颈黏液',
  ELEVATION_GAINED: '累计爬升高度',
  FLOORS_CLIMBED: '爬楼层数',
  HEART_RATE_VARIABILITY: '心率变异性',
  INTERMENSTRUAL_BLEEDING: '经间期出血',
  LEAN_BODY_MASS: '去脂体重',
  MENSTRUATION: '月经',
  MINDFULNESS: '正念训练',
  OVULATION_TEST: '排卵测试',
  PLANNED_EXERCISE: '计划运动',
  POWER: '运动功率',
  RESPIRATORY_RATE: '呼吸频率',
  RESTING_HEART_RATE: '静息心率',
  SEXUAL_ACTIVITY: '性活动',
  SKIN_TEMPERATURE: '皮肤温度',
  SPEED: '运动速度',
  VO2_MAX: '最大摄氧量',
  WHEELCHAIR_PUSHES: '轮椅推动次数',
  STEPS: '步数',
  HEART_RATE: '心率',
  SLEEP: '睡眠',
  BLOOD_GLUCOSE: '血糖',
  BLOOD_PRESSURE: '血压',
  WEIGHT: '体重',
  HEIGHT: '身高',
  DISTANCE: '距离',
  EXERCISE: '运动',
  TOTAL_CALORIES_BURNED: '总消耗热量',
  ACTIVE_CALORIES_BURNED: '活动消耗热量',
  BODY_FAT: '体脂',
  BODY_TEMPERATURE: '体温',
  OXYGEN_SATURATION: '血氧饱和度',
  NUTRITION: '营养摄入',
  HYDRATION: '饮水量'
}
export const healthPermissions: Record<string, [string, string, number]> = {
  'health.READ_HEALTH_DATA_HISTORY': [
    '读取历史健康数据',
    '允许在已有数据类型授权范围内读取更早的 Health Connect 历史记录。',
    1
  ],
  'health.READ_HEALTH_DATA_IN_BACKGROUND': [
    '后台读取健康数据',
    '允许在后台读取用户已授权的 Health Connect 健康数据。',
    1
  ],
  'health.READ_EXERCISE_ROUTES': [
    '读取运动路线',
    '允许读取 Health Connect 运动路线，可能包含精确位置轨迹。',
    1
  ],
  'health.WRITE_EXERCISE_ROUTE': ['写入运动路线', '允许向 Health Connect 写入运动轨迹。', 1],
  'health.WRITE_MEDICAL_DATA': ['写入医疗记录', '允许向 Health Connect 写入医疗记录。', 1]
}
for (const [type, label] of Object.entries(health)) {
  healthPermissions['health.READ_' + type] = [
    '读取' + label,
    '允许从 Health Connect 读取用户授权范围内的' + label + '记录。',
    1
  ]
  healthPermissions['health.WRITE_' + type] = [
    '写入' + label,
    '允许向 Health Connect 写入' + label + '记录。',
    1
  ]
}

const medical = {
  ALLERGIES_INTOLERANCES: '过敏与不耐受',
  CONDITIONS: '疾病与诊断',
  LABORATORY_RESULTS: '实验室检查结果',
  MEDICATIONS: '用药',
  PERSONAL_DETAILS: '个人基本信息',
  PRACTITIONER_DETAILS: '医疗人员信息',
  PREGNANCY: '妊娠',
  PROCEDURES: '医疗处置',
  SOCIAL_HISTORY: '社会生活史',
  VACCINES: '疫苗接种',
  VISITS: '就诊',
  VITAL_SIGNS: '生命体征'
}
for (const [type, label] of Object.entries(medical)) {
  healthPermissions['health.READ_MEDICAL_DATA_' + type] = [
    '读取' + label,
    '允许读取 Health Connect 医疗记录中的' + label + '信息。',
    1
  ]
}
