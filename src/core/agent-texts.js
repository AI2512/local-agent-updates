// agent-texts.js — what the agent loop (agent.js) says to the model and the person.

export const LOOP_TEXT = 'Your last reply went into a loop: you repeated the same short lines (like "Let me write." "OK." "Emit.") and never made the call, so it was cut off. Do not plan again. Make the next tool call right now, or give your answer.';
export const CUT_TEXT = 'Your last reply was cut off because it was too long. Go on from where it stopped, in smaller pieces.';
export const CUT_CALL_TEXT = 'Your reply was cut off because it was too long, so this call was incomplete and did not run. Send a smaller one. A long file goes in parts: write the first part with write_file, then add each next part with write_file and append set to true.';
export const STOPPED_TEXT = 'Stopped by the person.';
export const PUSH_TEXT = 'You have read for 10 steps without changing anything. If you know enough, make the change now; if not, say exactly what you still need.';
export const REVIEW_TEXT = 'Before you finish, decide whether your work needs a review. If it was straightforward, everything the person asked for is 100% done and nothing is left to check, do not review it: say in one short sentence that it is done, call no tool, and stop. If you are not sure, or a test failed or was never run although there is one, review it: list each thing the person asked for and the cases it implies. For each, find the code that does it and the test that proves it. Fix what is missing, without weakening any test. Run the tests. Then give your final answer.';
export const VISION_TEXT = "Qwen4 can't read images right now. Start it with the vision file.";
