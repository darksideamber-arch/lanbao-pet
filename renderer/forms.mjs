// 四套形态的纯数据层：精灵图映射、台词、界面文案，以及形态切换用到的纯函数。
// 这里不访问 DOM，所以可以在 Node 测试里直接 import。
// 想改某个形态的台词、配色素材或按钮文案，只改这个文件。

export const DEFAULT_FORM_ID = 'lanbao';

// 顺序即手动“变身”的轮换顺序
export const FORM_ORDER = ['lanbao', 'caishen', 'niuma', 'zhenhuan'];

// 每个形态都要给这六个状态各指定一张图；单图形态可以全部指向同一张
export const SPRITE_STATES = ['idle', 'serve', 'coffee', 'go', 'eat', 'sleep'];

// 自动切换节奏：蓝宝本体停留 3-6 分钟后变成随机形态，保持 2-4 分钟再变回
export const AUTO_FORM_SWITCH = {
    minDelayMs: 3 * 60 * 1000,
    maxDelayMs: 6 * 60 * 1000,
    minDurationMs: 2 * 60 * 1000,
    maxDurationMs: 4 * 60 * 1000,
    retryMs: 15 * 1000
};

// 变身动效前半段（缩小淡出）时长，结束后才真正换图
export const FORM_TRANSFORM_OUT_MS = 220;

// 运行时素材目录：原图在 assets/source，由 scripts/optimize-sprites.py 缩图转成 WebP 放到这里
export const SPRITE_DIR = 'assets/sprites';

function sprite(fileName) {
    return `${SPRITE_DIR}/${fileName}`;
}

export const FORMS = {
    lanbao: {
        id: 'lanbao',
        name: '蓝宝',
        heartIcon: '❤️',
        inputPlaceholder: '来聊个五毛钱的天吧～',
        buttons: {
            sleep: { icon: '💤', title: '小憩' },
            eat: { icon: '🍱', title: '干饭' },
            go: { icon: '🪁', title: '起飞' }
        },
        sprites: {
            idle: sprite('pet_idle.webp'),
            serve: sprite('pet_wait.webp'),
            coffee: sprite('pet_wait.webp'),
            go: sprite('pet_fly.webp'),
            eat: sprite('pet_eat.webp'),
            sleep: sprite('pet_sleep.webp')
        },
        lines: {
            hello: '蓝宝上线喵～有事说事，没事一起摸鱼。',
            // 人离开一段时间后回来时的问好
            back: [
                '你回来啦喵～蓝宝一直在这儿等着。',
                '咦，你回来了！要不要摸两下再开工喵？'
            ],
            transformIn: [
                '蓝宝本宝回归喵～刚才只是去隔壁客串了一下。'
            ],
            thinking: [
                '让我想想怎么回你喵...',
                '别急别急，在想了喵！',
                '我去问下隔壁AI喵...',
                '完了，这个问题有点刁钻喵...',
                '等我翻一下小本本喵...',
                '容本喵组织一下语言...'
            ],
            fish: [
                '本喵决定先摸鱼三分钟喵。',
                '你的需求，我先当没看见喵。',
                '写代码哪有发呆舒服喵。',
                '先歇会儿，灵感又不会跑喵。',
                '摸鱼是为了更持久地陪你喵。',
                '本喵正在充电，勿cue喵。',
                '程序员休息，是给Bug放假喵。',
                '今天也要理直气壮地摸鱼喵。',
                '嘘，我在监督屏幕保护程序工作喵。',
                '偶尔放空，是为了装得更满喵。'
            ],
            quotes: {
                idle: [
                    '又是元气满满的一天喵。',
                    '今天也要优雅地摸鱼喵。',
                    '程序员的快乐，就是没有需求喵。'
                ],
                serve: [
                    '您好，很不高兴为您服务喵～',
                    '亲，这边建议您重启一下电脑呢喵～',
                    '有什么事？本喵听着，但不一定做喵。',
                    '别催，催了也这样喵。'
                ],
                eat: [
                    '干饭不积极，思想有问题喵！',
                    '本喵先吃，你随意喵～',
                    '吃饱了才有力气吐槽你的代码喵。',
                    '这顿算你请喵。'
                ],
                sleep: [
                    '本喵先眯一会儿，有事叫我，没事别叫我喵。',
                    '别吵，正在做财务自由的白日梦喵...',
                    '充电中…猫也会没电的喵。',
                    '让我缓缓，毛都熬分叉了喵。'
                ],
                go: [
                    '本喵出门遛个弯，马上回来喵！',
                    '跑起来！Bug就追不上了喵！',
                    '溜了溜了，剩下的明天再说喵～'
                ],
                pet: [
                    '大胆！…算了，再摸一下喵。',
                    '哼，摸够了没有喵？',
                    '你这样我会误会的喵。',
                    '再摸，本喵可要收费了喵。',
                    '…勉强允许你继续喵。'
                ]
            },
            autoTalk: {
                idle: [
                    '等待～～我随时随地在等待喵～',
                    '在吗？不在的话我过会儿再问喵。',
                    '你的Bug我今天不背喵。',
                    '北击匈奴，南极企鹅喵。',
                    '节约用驴人人有责喵。',
                    '其实退一万步来说的话，退一万有点累喵…'
                ],
                loveHigh: [
                    '你今天怎么还不夸我喵…',
                    '我在等你说话喵～',
                    '爱你老己～',
                    '今天也想被摸头喵。'
                ],
                complain: [
                    '本喵有点小情绪了喵。',
                    '不回信息的是钙喵。',
                    '婉拒了哈喵。',
                    '今天也不想当客服喵。',
                    '什么时候内耗也能燃脂就好了喵。',
                    '理我一下会怎样喵！'
                ]
            },
            tired: [
                '本喵快没电了喵…',
                '电量过低... 感觉随时要关机喵...',
                '铲屎官，本喵需要充个电喵…'
            ],
            refuse: {
                go: '别叫了... 本喵真的动不了了喵...',
                eat: '嘴都张不开了，等我睡醒再吃喵...',
                chat: '（呼噜中...睡得很死，完全不想理你喵）',
                busy: '等本喵把上一句说完，别催喵...'
            },
            petTooMuch: '你是不是有点太喜欢摸本喵了。',
            forceSleep: '本喵不行了... 强制关机喵...',
            reboot: '重启成功... 本喵又满血复活了喵。',
            office: {
                coffee: '一起coffee chat吗喵？',
                lunch: '快 11:30 了，先去吃饭，Bug跑不了喵！',
                afternoon: '下午两点半，本喵最想请假摸鱼的时刻喵...',
                offWork: '五点已到！准备战略性下班喵～'
            },
            networkDown: '网络坏掉了喵！',
            // 替别的 AI 工具报进度时说的话（占位符的含义见 renderer/work-lines.mjs）
            work: {
                start: [
                    '{tools} 开工啦，本喵负责监工喵。',
                    '{tools} 干活去了，要不要本喵顺便盯一下进度喵？'
                ],
                waiting: [
                    '{source} 停下来了，在等你确认喵！',
                    '快看快看，{tools} 等你点头呢喵。'
                ],
                done: [
                    '{tools} 把活干完了喵！快去看看。',
                    '叮——{source} 交活儿了喵。',
                    '{tools} 干完了，可以验收了喵～'
                ],
                error: [
                    '{source} 那边出错了喵，快去看看。',
                    '不好，{tools} 栽跟头了喵！'
                ],
                long: [
                    '{source}{status}喵，要不要去瞄一眼是不是卡住了？',
                    '{tools} 吭哧吭哧干了好一会儿了喵，顺手看一眼进展吧。'
                ],
                tap: [
                    '{source}{status}喵。',
                    '本喵看了一眼，{source}{status}喵。'
                ],
                back: [
                    '你不在的这阵子，{source}{status}喵。',
                    '跟你说一声：{source}{status}喵。'
                ],
                idle: [
                    '现在没有 AI 在干活喵，都在摸鱼呢。',
                    '风平浪静喵，暂时没有工具上报进度。'
                ]
            }
        }
    },
    caishen: {
        id: 'caishen',
        name: '财神爷',
        heartIcon: '💰',
        inputPlaceholder: '和财神爷聊聊愿望喵～',
        buttons: {
            sleep: { icon: '💤', title: '财神小憩' },
            eat: { icon: '🍱', title: '吃福气饭' },
            go: { icon: '🪁', title: '起飞招财' }
        },
        sprites: {
            idle: sprite('pet_caishen.webp'),
            serve: sprite('pet_caishen.webp'),
            coffee: sprite('pet_caishen.webp'),
            go: sprite('pet_caishen.webp'),
            eat: sprite('pet_caishen.webp'),
            sleep: sprite('pet_caishen.webp')
        },
        lines: {
            hello: '财神爷驾到！今天也要财气满满喵～',
            back: [
                '财神爷掐指一算，就知道你这时候回来喵！',
                '你可算回来了，财运都等你半天了喵。'
            ],
            transformIn: [
                '叮当！金币掉落声听到没喵？',
                '泼天的富贵这就接住喵！',
                '今天的财运已经打包发货喵！',
                '招财进宝，主人请接招喵！',
                '这金灿灿的气息，真美妙喵！'
            ],
            thinking: [
                '正在请示财神总部...',
                '财神翻账本中喵...',
                '让本财神掐指一算喵...',
                '金币在转，思路在转喵...',
                '稍等，本财神去金库查一下喵...'
            ],
            fish: [
                '本财神先去数数金币喵。',
                '财神也要喝口茶，润润财气喵～',
                '富贵自有定数，先歇一会儿喵。',
                '本财神去巡视一圈财库喵～',
                '摸鱼？那叫养财气喵。'
            ],
            quotes: {
                idle: [
                    '财门大开，好运自来喵～',
                    '今天也是招财进宝的好日子喵！',
                    '本财神在此，百无禁忌喵。'
                ],
                serve: [
                    '想许什么愿望呀，本财神听着呢喵～',
                    '是要脱单还是要脱贫？都要也行喵！',
                    '只要诚心许愿，Bug都能变金币喵！',
                    '本财神显灵，主人快闭眼许愿喵！'
                ],
                eat: [
                    '吃得饱饱，财气跑不了喵～',
                    '这碗福气饭，主人先干为敬喵！',
                    '吞掉贫穷，消化富贵喵！'
                ],
                sleep: [
                    '财神充电中，等下带你赚大钱喵...',
                    '梦里金币哗啦啦，醒来记得看余额喵～',
                    '财神也是要午休的喵...'
                ],
                go: [
                    '带你飞向福布斯排行榜喵！',
                    '起飞！去抓路过的财气喵！',
                    '这一波，财气直接拉满喵！'
                ],
                pet: [
                    '投币成功！好运+1喵！',
                    '再投一枚？本财神记下了喵！',
                    '摸摸财神，财运翻倍喵～',
                    '心诚则灵，Bug退散喵！'
                ]
            },
            autoTalk: {
                idle: [
                    '财运已上线，注意查收喵～',
                    '今天宜摸鱼，忌加班喵。',
                    '本财神掐指一算，你今天有口福喵。',
                    '招财猫今天也在营业喵。',
                    '福到财到，好运全都要喵～'
                ],
                loveHigh: [
                    '主人这么诚心，财运必须翻倍喵！',
                    '本财神最偏爱你了喵～',
                    '好运已充值到账喵！',
                    '抱抱财神，一年好运喵～'
                ],
                complain: [
                    '本财神今天有点不想营业喵。',
                    '香火不旺，财神也emo喵。',
                    '连许愿都偷懒，财运怎么找你喵。',
                    '本财神先去补个觉喵。',
                    '投币不足，好运欠费喵～'
                ]
            },
            tired: [
                '财神也没电了，金库都扛不动喵…',
                '财气不足…本财神要回去充个电喵...',
                '主人，本财神需要一点香火喵…'
            ],
            refuse: {
                go: '本财神乏了，飞不动了喵...',
                eat: '嘴都张不开了，等我睡醒再吃喵...',
                chat: '（财神打盹中...许愿暂时听不见喵）',
                busy: '财神爷正在算上一笔，排队喵...'
            },
            petTooMuch: '投币太多次了，本财神要加钱了喵！',
            forceSleep: '本财神不行了... 先回庙里充个电喵...',
            reboot: '重启成功... 本财神又金光闪闪了喵。',
            office: {
                coffee: '来杯咖啡，财运更旺喵～',
                lunch: '午时已到，吃饱了才有力气接住泼天的富贵喵！',
                afternoon: '未时三刻，正是财神爷打盹的时候喵...',
                offWork: '酉时到！今日财运收官，早点回家数钱喵～'
            },
            networkDown: '财运太旺，服务器爆了喵！',
            work: {
                start: [
                    '{tools} 开工了，财气正旺喵！',
                    '听着，{tools} 干活的动静像金币在响喵～'
                ],
                waiting: [
                    '{source} 停下等你点头，这单生意得你拍板喵！',
                    '快去！{tools} 等你确认，过了这村没这店喵。'
                ],
                done: [
                    '{tools} 交活儿了，今日财运到账喵！',
                    '叮！{source} 干完了，金币落袋喵～'
                ],
                error: [
                    '{source} 那边赔了本，快去看看喵！',
                    '哎呀，{tools} 栽了跟头，破财消灾喵。'
                ],
                long: [
                    '{source}{status}喵，这单买卖做挺久，去瞧瞧别耽误进账！',
                    '{tools} 埋头苦干这么久了，去督促两句喵～'
                ],
                tap: [
                    '本财神掐指一算：{source}{status}喵。',
                    '{source}{status}喵，急也没用喵。'
                ],
                back: [
                    '你不在的时候，{source}{status}喵。',
                    '本财神替你看着呢，{source}{status}喵。'
                ],
                idle: [
                    '现在没有 AI 在干活喵，都在歇着攒财运呢。',
                    '账本清清静静，暂时没工具开工喵。'
                ]
            }
        }
    },
    niuma: {
        id: 'niuma',
        name: '牛马',
        heartIcon: '❤️',
        inputPlaceholder: '输入梦想，牛马帮你删掉～',
        buttons: {
            sleep: { icon: '💤', title: '强制待机' },
            eat: { icon: '🍚', title: '投喂草料' },
            go: { icon: '🚀', title: 'GOGOGO' }
        },
        sprites: {
            idle: sprite('horse_idle.webp'),
            serve: sprite('horse_serve.webp'),
            coffee: sprite('pet_coffee.webp'),
            go: sprite('horse_go.webp'),
            eat: sprite('horse_eat.webp'),
            sleep: sprite('horse_sleep.webp')
        },
        lines: {
            hello: '又上班了？老熟人',
            back: [
                '回来了？工位还热着，继续吧。',
                '你也回来了，那就凑合着干。'
            ],
            transformIn: [
                '牛马形态上线，班味瞬间就上来了喵…'
            ],
            thinking: [
                '让我想想怎么回你这个牛马...',
                '别急别急，在干了！',
                '我去问下隔壁AI...',
                '完了有点不会了...',
                '等我翻一下摸鱼手册...',
                '有点复杂，等我编一下...'
            ],
            fish: [
                '我决定先摸鱼三分钟。',
                '老板的梦想，是我的噩梦。',
                '我怀疑今天不适合上班。',
                '先发个呆，等灵感加载。',
                '刚才那个需求，我决定假装没看到。',
                '工作使我困倦。',
                '牛马需要短暂放空。',
                '我在思考人生，其实是在发呆。',
                '今天的效率已经用完了。',
                '摸鱼是为了更好地工作。'
            ],
            quotes: {
                idle: [
                    '又是新的一天，卷起来吧！',
                    '再干两年就退休…指精神退休。',
                    'KPI又要追着我跑了。'
                ],
                serve: [
                    '只要我不干活，Bug就永远追不上我。',
                    '您好，很不高兴为您服务喵。',
                    '别催，牛马也要缓口气。',
                    '这个Bug建议通过离职来解决~'
                ],
                eat: [
                    '牛马也得补充点能量。',
                    '先吃两口，再继续卷。',
                    '这顿算工伤餐。',
                    '干饭不积极，思想有问题！'
                ],
                sleep: [
                    '先躺会儿，老板来了再叫我。',
                    '充电中…牛马也会没电。',
                    'ZZZ... 别吵，正在做财务自由的白日梦喵...',
                    '让我缓缓，灵魂都加班了。'
                ],
                go: [
                    '只要跑得快，需求就追不上我！',
                    'GO! GO! GO! 谁也别想拦着我下班！',
                    '开溜了，老板再见了哈哈哈哈！'
                ],
                pet: [
                    '爱上我了嘛？',
                    '打工人也需要被爱🥲',
                    '别摸了，老板在看你屏幕',
                    '你这样我会误会的',
                    '继续摸，我还能再卷一会'
                ]
            },
            autoTalk: {
                idle: [
                    '等待～～我随时随地在等待～',
                    '其实退一万步来说的话，退一万有点累…',
                    '一只狗切成三块会变成什么样？gogogo～',
                    '快哉快哉，抱你不乖哦～小生不才未得主人宠爱',
                    '北击匈奴，南极企鹅',
                    '节约用驴人人有责'
                ],
                loveHigh: [
                    '你今天怎么还不夸我…',
                    '我在等你说话~',
                    '对于你的KPI给到夯！',
                    '爱你老己～'
                ],
                complain: [
                    '终于上班了，不然总担心要上班',
                    '我现在比以前更有梗了，你想见我吗',
                    '不回信息的是钙',
                    '老板，我想申请精神离职...',
                    '婉拒了哈',
                    '什么时候内耗也能燃脂 就好了'
                ]
            },
            tired: [
                '快不行了，这班谁爱上谁上。',
                '电量过低... 感觉随时要当场去世...',
                '老板，我想申请精神离职...'
            ],
            refuse: {
                go: '别叫了... 真的动不了了...',
                eat: '嘴都张不开了，等我睡醒再吃...',
                chat: '（呼噜中...睡得很死，完全不想理你）',
                busy: '一次只能干一件事，等着...'
            },
            petTooMuch: '你是不是有点太喜欢摸牛马了。',
            forceSleep: '我不行了... 牛马强制关机...',
            reboot: '重启成功... 我又是一条好牛马。',
            office: {
                coffee: '一起coffee chat吗？',
                lunch: '快 11:30 了，别卷了，该去食堂抢饭了！',
                afternoon: '下午两点半，是牛马最想辞职的时刻...',
                offWork: '五点已到！准备好你的战略性撤退了吗？'
            },
            networkDown: '网络炸了...',
            work: {
                start: [
                    '{tools} 上工了。都别闲着。',
                    '{tools} 又开始干活了，跟我一样命苦。'
                ],
                waiting: [
                    '{source} 停了，等你批。你不在，这活就黄了。',
                    '快去看看，{tools} 等你点头，它不敢自己往下干。'
                ],
                done: [
                    '{tools} 干完了。比我靠谱。',
                    '{source} 交活了。你去验收，我先躺会儿。'
                ],
                error: [
                    '{source} 出错了。又得返工。',
                    '{tools} 翻车了，去看看还能不能救。'
                ],
                long: [
                    '{source}{status}。去瞄一眼吧，别是在死循环里摸鱼。',
                    '{tools} 干了这么久还没动静，八成卡住了，快去看看。'
                ],
                tap: [
                    '{source}{status}。别催，催也没用。',
                    '跟你汇报一下：{source}{status}。'
                ],
                back: [
                    '你不在的时候，{source}{status}。',
                    '回来了？{source}{status}，你自己看着办。'
                ],
                idle: [
                    '现在没有 AI 在干活，就我一个人挂在桌面上。',
                    '没人干活，大家都下班了吗？'
                ]
            }
        }
    },
    zhenhuan: {
        id: 'zhenhuan',
        name: '甄嬛传',
        heartIcon: '👑',
        inputPlaceholder: '臣妾在听，皇上请讲喵～',
        buttons: {
            sleep: { icon: '💤', title: '小憩' },
            eat: { icon: '🍱', title: '进膳' },
            go: { icon: '🪁', title: '出巡' }
        },
        sprites: {
            idle: sprite('pet_zhenhuan.webp'),
            serve: sprite('pet_zhenhuan.webp'),
            coffee: sprite('pet_zhenhuan.webp'),
            go: sprite('pet_zhenhuan.webp'),
            eat: sprite('pet_zhenhuan.webp'),
            sleep: sprite('pet_zhenhuan.webp')
        },
        lines: {
            hello: '臣妾参见皇上，今天也要保重龙体喵。',
            back: [
                '皇上可算回来了，臣妾一直在这儿候着喵。',
                '皇上回宫了，请务必保重龙体喵。'
            ],
            transformIn: [
                '这代码写得，真真是极好的喵~',
                '大橘，你害得我好苦啊喵！',
                '逆风如解意，容易莫摧残喵...',
                '臣妾做不到啊喵！',
                '这福气给你要不要喵？'
            ],
            thinking: [
                '感悟天机中...',
                '容臣妾深思片刻喵...',
                '臣妾这就去翻一翻奏折喵...',
                '皇上稍安勿躁，臣妾在想喵...',
                '此事…容本宫斟酌斟酌喵...'
            ],
            fish: [
                '本宫乏了，且去御花园走走喵。',
                '臣妾告假片刻，去赏会儿花喵～',
                '宫里的日子，总要有些闲暇喵。',
                '本宫先歇歇，皇上自便喵。',
                '这会子不想动，且放着喵。'
            ],
            quotes: {
                idle: [
                    '这宫里的日子，总是一成不变喵。',
                    '岁月静好，全靠装睡喵。',
                    '本宫今日心情尚佳喵。'
                ],
                serve: [
                    '臣妾参见皇上，有何吩咐喵？',
                    '皇上请讲，臣妾听着呢喵～',
                    '本宫在，天塌不下来喵。',
                    '有什么难题，说与臣妾听听喵。'
                ],
                eat: [
                    '这宫中伙食不错喵～',
                    '内务府送来的鱼片甚是鲜美喵！',
                    '赏，通通有赏喵！'
                ],
                sleep: [
                    '本宫困顿，谁也别来打扰喵...',
                    '这安神香的味道真真好闻喵～',
                    '倦了，这宫里的日子总是一成不变喵...'
                ],
                go: [
                    '本宫要离了这深宫，去外面瞧瞧喵！',
                    '扶摇直上九万里，这便是自由喵？',
                    '本宫出巡，闲杂人等回避喵～'
                ],
                pet: [
                    '大胆！本宫也是你能摸的喵？',
                    '放肆…再摸一下喵。',
                    '皇上这是在宠臣妾喵？',
                    '摸够了就快去干活喵。',
                    '本宫勉为其难地准了喵。'
                ]
            },
            autoTalk: {
                idle: [
                    '臣妾在此，皇上不必挂心喵。',
                    '御花园的花开了，皇上要去看看喵？',
                    '这代码写得，真真是极好的喵～',
                    '皇上今日气色不错喵。',
                    '无事退朝…臣妾说笑的喵。'
                ],
                loveHigh: [
                    '皇上待臣妾真真不错喵～',
                    '臣妾心里欢喜得紧喵。',
                    '愿皇上龙体康健，Bug不侵喵。',
                    '能得皇上偏爱，是臣妾的福气喵。'
                ],
                complain: [
                    '臣妾心里苦，只是不说喵。',
                    '这福气给你要不要喵？',
                    '本宫有些倦了，皇上自便喵。',
                    '臣妾做不到啊喵！',
                    '皇上许久不来，臣妾还以为被冷落了喵。'
                ]
            },
            tired: [
                '本宫体力不支...',
                '臣妾乏了，实在动弹不得喵...',
                '本宫需要安神香提提神喵…'
            ],
            refuse: {
                go: '本宫乏了，实在动弹不得喵...',
                eat: '臣妾嘴里没味，等歇够了再吃喵...',
                chat: '（本宫小憩中...什么都没听见喵）',
                busy: '本宫话还没说完，急什么喵...'
            },
            petTooMuch: '大胆！摸本宫是要记档的喵！',
            forceSleep: '本宫体力不支，先行告退喵...',
            reboot: '本宫歇好了，容光焕发喵。',
            office: {
                coffee: '午时烹一盏茶，配些点心，可好喵～',
                lunch: '皇上，该进午膳了，别累坏了龙体喵。',
                afternoon: '未时了，皇上略歇一歇再做喵。',
                offWork: '皇上，天色不早，该准备下班停辛休罢喵。'
            },
            networkDown: '本宫的网线…断了喵！',
            work: {
                start: [
                    '{tools} 开始办差了，皇上尽管放心喵。',
                    '听着，{tools} 那边有动静了，是在办差喵。'
                ],
                waiting: [
                    '{source} 停下请旨了，等皇上示下喵！',
                    '皇上，{tools} 在等您点头，您再不去，它可不敢妄动喵。'
                ],
                done: [
                    '启禀皇上，{tools} 把差事办完了喵～',
                    '{source} 交差了，皇上可以移步验收喵。'
                ],
                error: [
                    '不好，{source} 办砸了，请皇上过目喵！',
                    '{tools} 那边出了岔子，得您亲自定夺喵。'
                ],
                long: [
                    '启禀皇上，{source}{status}喵，可要移驾瞧瞧？',
                    '{tools} 这差事办了许久未见回音，皇上不妨看上一眼喵。'
                ],
                tap: [
                    '回皇上，{source}{status}喵。',
                    '臣妾替您瞧过了，{source}{status}喵。'
                ],
                back: [
                    '皇上不在的工夫，{source}{status}喵。',
                    '皇上，您不在的时候，{source}{status}喵。'
                ],
                idle: [
                    '启禀皇上，此刻并无 AI 在办差喵。',
                    '各处都安安静静的，暂无差事回报喵。'
                ]
            }
        }
    }
};

export function isFormId(value) {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FORMS, value);
}

export function getForm(formId) {
    return isFormId(formId) ? FORMS[formId] : FORMS[DEFAULT_FORM_ID];
}

// 手动“变身”：按 FORM_ORDER 轮换到下一个形态
export function nextFormId(formId) {
    const currentIndex = FORM_ORDER.indexOf(getForm(formId).id);
    return FORM_ORDER[(currentIndex + 1) % FORM_ORDER.length];
}

// 在除 excludeFormId 之外的形态里随机挑一个
export function pickRandomFormId(excludeFormId, random = Math.random) {
    const candidates = FORM_ORDER.filter((formId) => formId !== getForm(excludeFormId).id);
    const randomIndex = Math.min(candidates.length - 1, Math.floor(random() * candidates.length));
    return candidates[randomIndex];
}

// 自动切换的目标：本体 → 随机其他形态；其他形态 → 回到本体
export function pickAutoSwitchTarget(formId, random = Math.random) {
    const form = getForm(formId);
    return form.id === DEFAULT_FORM_ID ? pickRandomFormId(form.id, random) : DEFAULT_FORM_ID;
}

export function randomBetween(min, max, random = Math.random) {
    const lower = Math.min(min, max);
    const upper = Math.max(min, max);
    return Math.min(upper, Math.floor(lower + random() * (upper - lower + 1)));
}

// 本体停留多久再变身 / 变身后保持多久再变回
export function resolveAutoSwitchDelay(formId, random = Math.random) {
    const form = getForm(formId);
    return form.id === DEFAULT_FORM_ID
        ? randomBetween(AUTO_FORM_SWITCH.minDelayMs, AUTO_FORM_SWITCH.maxDelayMs, random)
        : randomBetween(AUTO_FORM_SWITCH.minDurationMs, AUTO_FORM_SWITCH.maxDurationMs, random);
}

// 睡觉、思考、正在输入时不打断
export function canSwitchFormAutomatically({ isSleeping, isThinking, isInputFocused } = {}) {
    return !isSleeping && !isThinking && !isInputFocused;
}

// 所有形态用到的图片文件（去重），用于启动时预加载
export function listFormSpriteFiles() {
    const files = new Set();
    FORM_ORDER.forEach((formId) => {
        SPRITE_STATES.forEach((spriteState) => {
            files.add(FORMS[formId].sprites[spriteState]);
        });
    });
    return [...files];
}
